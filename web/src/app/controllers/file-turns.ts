// The page's changes to its files, in one queue of turns. A turn is a few store calls that nothing may come between,
// plus what the open tabs do about them.
//
// A turn's body is a generator, not an async function, so that it can wait for the store and for nothing else: a dialog
// awaited here would hold up every later Save. The body asks for a store call with `yield*`. The runner (perform) makes
// the call, then resumes the body with the answer, or throws the store's error into it at that line:
//
//   fileTurn(function* (io) {
//     const files = yield* io.list();
//     if (files.some((f) => f.path === path)) throw new Error(`${path} already exists`); // rejects the turn
//     yield* io.write(path, new Uint8Array(0));
//     return path; // what fileTurn resolves to
//   });
//
// A helper that makes store calls is a generator too, called with `yield*`. Work that waits for anything else goes
// after the turn, in the caller.

import type { FileInfo } from "#app/types.ts";

import { SequentialPromiseQueue } from "#app/lib/async/promise-queue.ts";

import type { Expectation, FileStore } from "#engine/store.ts";

import { store } from "./store.ts";

// a type only `op` can make, so that yielding a promise, or anything else, does not compile
declare const opBrand: unique symbol;

interface StoreRequest {
  name: string;
  run: () => Promise<unknown>;
}
const requests = new WeakSet<object>();

function* op<T>(name: string, run: () => Promise<T>): Turn<T> {
  const request: StoreRequest = { name, run };
  requests.add(request);
  return (yield request as unknown as Op) as T;
}

type Target = Pick<FileStore, "list" | "info" | "read" | "write" | "mkdir" | "rename" | "remove">;
const turns: {
  store: Target;
  // set while a body's code runs, to catch a turn inside a turn: each would wait for the other
  inBody: { nested: boolean } | null;
} = { store, inBody: null };

const io: Io = {
  list: () => op("list", () => turns.store.list()),
  read: (path) => op(`read ${path}`, () => turns.store.read(path)),
  write: (path, data, expect) => op(`write ${path}`, () => turns.store.write(path, data, expect)),
  info: (path) => op(`info ${path}`, () => turns.store.info(path)),
  mkdir: (path) => op(`mkdir ${path}`, () => turns.store.mkdir(path)),
  rename: (from, to) => op(`rename ${from}`, () => turns.store.rename(from, to)),
  remove: (path) => op(`remove ${path}`, () => turns.store.remove(path)),
  // in an object: as a bare promise, the runner would wait for it
  issue: (path, data, expect) => op(`issue ${path}`, async () => ({ answer: turns.store.write(path, data, expect) })),
};

const turnQueue = new SequentialPromiseQueue();

class TurnTimeout extends Error {
  override name = "TurnTimeout";
  declare late: Promise<unknown>;
}

async function callWithTimeout(request: StoreRequest): Promise<unknown> {
  const OP_TIMEOUT_MS = 30_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // async, so that a store method that throws at once still clears the timer
  const answer = (async () => request.run())();
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const message = `the store did not answer ${request.name} within ${OP_TIMEOUT_MS / 1000} s; it may still do it`;
      reject(Object.assign(new TurnTimeout(message), { late: answer }));
    }, OP_TIMEOUT_MS);
  });

  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

async function perform<T>(body: (io: Io) => Turn<T>): Promise<T> {
  const self = { nested: false };
  const it = body(io);

  const resume = (move: () => IteratorResult<Op, T>) => {
    turns.inBody = self;
    try {
      return move();
    } finally {
      turns.inBody = null;
    }
  };

  const end = (e: Error) => {
    resume(() => it.return(undefined as T));
    return e;
  };

  let next = resume(() => it.next());
  for (;;) {
    if (self.nested) throw end(new Error("a turn cannot start inside another turn"));
    if (next.done) return next.value;

    const request = next.value as unknown as StoreRequest;
    if (!requests.has(request)) {
      throw end(new Error("a turn yielded something that is not a store operation: yield* io.<op>(...)"));
    }

    let value: unknown;
    try {
      value = await callWithTimeout(request);
    } catch (e) {
      // An IndexedDB call cannot be cancelled and may still be applied, so the body is ended without being told that it
      // failed. The store keeps the order of its calls: those of the next turn land after it.
      if (e instanceof TurnTimeout) throw end(e);
      next = resume(() => it.throw(e));
      continue;
    }
    next = resume(() => it.next(value));
  }
}

interface Issued {
  answer: Promise<FileInfo>;
}

interface Op {
  readonly [opBrand]: true;
}
export type Turn<T> = Generator<Op, T, unknown>;

export interface Io {
  list(): Turn<FileInfo[]>;
  read(path: string): Turn<Uint8Array<ArrayBuffer>>;
  write(path: string, data: Uint8Array, expect?: Expectation): Turn<FileInfo>;
  info(path: string): Turn<FileInfo | null>;
  mkdir(path: string): Turn<void>;
  rename(from: string, to: string): Turn<void>;
  remove(path: string): Turn<void>;
  /**
   * Starts a write without waiting, so a slow one holds up no other turn; the caller awaits `answer` after its turn.
   */
  issue(path: string, data: Uint8Array, expect?: Expectation): Turn<Issued>;
}

/** What the store may still answer to the call that ended its turn at the time limit; null for another error. */
export const lateAnswer = (e: unknown): Promise<unknown> | null => (e instanceof TurnTimeout ? e.late : null);

export function turnsOn(s: Target): void {
  turns.store = s;
}

export async function fileTurn<T>(body: (io: Io) => Turn<T>): Promise<T> {
  if (turns.inBody) {
    turns.inBody.nested = true;
    throw new Error("a turn cannot start inside another turn");
  }
  return turnQueue.enqueue(() => perform(body));
}
