// The stand-ins that the app-*.test.ts files share. A wiring must end with the drop record its test expects (empty,
// unless expectDrops names the events), so a stale event in any of them fails the test.

import assert from "node:assert/strict";
import { afterEach, beforeEach } from "node:test";

import type { ReadonlySignal, Signal } from "@preact/signals-core";

import type { Banner, EngineState, EngineStateName, LastRun, LogItem, RunHead } from "#app/types.ts";
import type {
  Build,
  CrashCause,
  Downloaded,
  FileInfo,
  Ops,
  Progress,
  ReadOps,
  ResetKind,
  RunResult,
  StoreCause,
} from "#engine/types.ts";

import type { Ending, Reply } from "#engine/machine.ts";

import type { Builds, Lifecycle, Reader } from "#engine/client.ts";

import { bytes, sleep, tick } from "./helpers.ts";

// Every member's fields at once, for reading in assertions.
export type AnyLogItem = { t: LogItem["t"] } & Partial<{
  run: RunHead;
  runId: number;
  first: boolean;
  text: string;
  streaming: boolean;
  unsaved: string[];
  end: LastRun;
  n: number;
}>;
export type AnyBanner = { b: Banner["b"] } & Partial<{
  reason: string;
  kind: ResetKind;
  cause: CrashCause | StoreCause | null;
  path: string;
  message: string;
}>;

// The controllers need localStorage as they load, so the `await import`s stay below this.
export const stored = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => (stored.has(k) ? stored.get(k) : null),
    setItem: (k: string, v: unknown) => stored.set(k, String(v)),
    removeItem: (k: string) => stored.delete(k),
  },
});

export const { S } = await import("./state-all.ts");
export const D = await import("#app/controllers/documents.ts");
D.startDocuments();
export const engine = await import("#app/controllers/engine.ts");
export const { runCode, runCommand, clearLog, canClearLog, moreRows, handlers } = await import(
  "#app/controllers/run.ts"
);
export const { addFileGraph, MAX_GRAPHS } = await import("#app/controllers/graphs.ts");
const { connectFiles } = await import("#app/controllers/files.ts");
export const { keep, afterRun, downloadAll } = await import("#app/controllers/files.ts");
export const { startEngine } = await import("#app/controllers/start.ts");
export const { cycleTheme, startTheme } = await import("#app/state/theme.ts");
export const { setSplit, toggleWrap } = await import("#app/state/layout.ts");
export const { decodeText } = await import("#app/controllers/file-open.ts");
export const { watchViewport, KEYBOARD_MIN_PX, SETTLE_MS } = await import("#app/controllers/viewport.ts");

export function state<N extends EngineStateName>(name: N): Extract<EngineState, { s: N }> {
  const st = S.engine.value;
  assert.equal(st.s, name);
  return st as Extract<EngineState, { s: N }>;
}
export const logItems = (): AnyLogItem[] => S.log.value;
export const banners = (): AnyBanner[] => S.banners.value;
/** For setting what only its owner writes in the page. */
export const writable = <T>(signal: ReadonlySignal<T>) => signal as Signal<T>;

export { tick };
/** A rejection nobody waits for is not an error. */
export type Later<T = unknown> = Promise<T> & {
  resolve(value?: T | PromiseLike<T>): void;
  reject(error: unknown): void;
};
export const later = <T = unknown>(): Later<T> => {
  let resolveIt!: (value: T | PromiseLike<T>) => void;
  let rejectIt!: (error: unknown) => void;

  const p = new Promise<T>((resolve, reject) => {
    resolveIt = resolve;
    rejectIt = reject;
  });
  p.catch(() => {});
  return Object.assign(p, { resolve: resolveIt, reject: rejectIt }) as Later<T>;
};
export const result = (more: object = {}) =>
  ({
    rc: 0,
    error: null,
    error_command: null,
    log: "",
    results: { runId: 1, e: {}, r: {}, e_changed: false, r_changed: false },
    nobs: 0,
    nvars: 0,
    new_graphs: 0,
    images: [],
    error_line: null,
    graph_commands: [],
    graph_lines: [],
    files: [],
    ...more,
  }) as unknown as RunResult;
export const failure = (message: string, more: object) => Object.assign(new Error(message), more);
export const SENTENCE = (reason: string) => `session reset: ${reason}. Data in memory is lost; your files are kept.`;
export const BUILD: Build = {
  built: 777,
  files: { snapshot: { name: "heap.bin", raw: 4, size: 2 }, bundle: { name: "bundle.bin", raw: 4, size: 2 } },
};
export const DONE: Downloaded = { cached: true, received: 100, total: 100, build: BUILD };
export const CRASH = { type: "crashed", cause: "error", reason: "unknown", detail: "boom" } as const;
export const FILE: RunHead = { kind: "file", path: "a.do", fresh_locals: true };

export type FakeRun = { args: Ops["run"]["args"]; onLog: (text: string) => void; done: Later<RunResult> };
export type FakeWorker = {
  ticket: number;
  build: Build | null;
  reply: Reply<"start-worker">;
  ended: Ending | null;
  runs: FakeRun[];
};
export type FakeDownload = { signal: AbortSignal; progress: (progress: Progress) => void; done: Later<Downloaded> };

// Does what the test says, when it says, but keeps the real transport's rules: start() throws while a worker is live,
// and end() fails the run and the waiting reads.
export class FakeTransport implements Reader, Lifecycle, Builds {
  isCached: boolean | Promise<boolean> = false;
  deaf = false; // download() does not hear its abort: the test can still complete it
  hold = false; // read ops wait (until their worker is ended)
  downloads: FakeDownload[] = [];
  buildFetches: Later<Build | null>[] = [];
  workers: FakeWorker[] = [];
  calls: [string, unknown][] = [];
  interrupted: number[] = [];
  forgetCount = 0;
  live: FakeWorker | null = null;
  waiting: Later<unknown>[] = [];
  get dl() {
    return this.downloads.at(-1)!;
  }
  get buildFetch() {
    return this.buildFetches.at(-1)!;
  }
  get worker() {
    return this.workers.at(-1)!;
  }
  get latestRun() {
    return this.worker.runs.at(-1)!;
  }

  async cached() {
    return this.isCached;
  }
  async forgetDownload() {
    this.forgetCount++;
  }
  download({ signal, onProgress }: { signal?: AbortSignal; onProgress?: (progress: Progress) => void }) {
    const done = later<Downloaded>();
    if (!this.deaf) signal!.addEventListener("abort", () => done.reject(new DOMException("stopped", "AbortError")));
    this.downloads.push({ signal: signal!, progress: onProgress!, done });
    return done;
  }
  build() {
    const fetched = later<Build | null>();
    this.buildFetches.push(fetched);
    return fetched;
  }

  start(ticket: number, build: Build | null, reply: Reply<"start-worker">) {
    if (this.live) throw new Error(`start(${ticket}): worker ${this.live.ticket} is still live`);
    this.live = { ticket, build, reply, ended: null, runs: [] };
    this.workers.push(this.live);
  }
  end(ticket: number, ending: Ending) {
    const worker = this.live;
    if (!worker) return;
    if (worker.ticket !== ticket) throw new Error(`end(${ticket}): the live worker is ${worker.ticket}`);
    this.live = null;
    worker.ended = ending;
    const error = failure(ending.reason, { kind: ending.kind });
    for (const run of worker.runs) run.done.reject(error);
    for (const call of this.waiting.splice(0)) call.reject(error);
  }
  run(ticket: number, args: Ops["run"]["args"], onLog: (text: string) => void) {
    const done = later<RunResult>();
    if (this.live?.ticket === ticket) this.live.runs.push({ args, onLog, done });
    else done.reject(failure("the engine is not running", { kind: "no-engine" }));
    return done;
  }
  interrupt(ticket: number) {
    this.interrupted.push(ticket);
  }

  async query<K extends keyof ReadOps>(op: K, args?: ReadOps[K]["args"]): Promise<ReadOps[K]["result"]> {
    this.calls.push([op, args]);
    if (!this.live) return Promise.reject(failure("the engine is not running", { kind: "no-engine" }));
    const answer = this.hold ? later() : Promise.resolve({ op });
    if (this.hold) this.waiting.push(answer as Later<unknown>);
    return answer as Promise<ReadOps[K]["result"]>;
  }
}
export type FakeStore = {
  blocked: boolean;
  onChange: null | (() => void);
  list: () => Promise<FileInfo[]>;
  zip?: () => Promise<Blob>;
  read: (path: string) => Promise<Uint8Array>;
  texts: Map<string, string>;
};
export const fakeStore = (paths: string[] = []): FakeStore => {
  const texts = new Map<string, string>();
  return {
    blocked: true,
    onChange: null,
    list: async () => paths.map((path) => ({ path, dir: false, size: 1, mtime: 1 })),
    texts,
    read: async (path) => {
      if (!texts.has(path)) throw new Error(`${path} not found`);
      return bytes(texts.get(path)!);
    },
  };
};
export const fakeLock = (free = true) => ({
  asked: [] as { steal?: boolean }[],
  async take(o: { steal?: boolean } = {}) {
    this.asked.push(o);
    return free || Boolean(o.steal);
  },
});

/** What the wiring in use must have dropped when it ends. */
let dropsWanted: ReturnType<typeof engine.drops> = [];
export const expectDrops = (wanted: typeof dropsWanted) => {
  dropsWanted = wanted;
};
export function checkDrops(when: string) {
  const wanted = dropsWanted;
  dropsWanted = [];
  assert.deepEqual(engine.drops(), wanted, `the drop record ${when}`);
}

export type Wiring = {
  free?: boolean;
  snapshotStart?: boolean;
  files?: string[];
  cached?: boolean | Promise<boolean>;
  manual?: boolean;
  graceMs?: number;
  canInterrupt?: boolean;
  transport?: Reader & Lifecycle & Builds;
};
export let client: FakeTransport, store: ReturnType<typeof fakeStore>, lock: ReturnType<typeof fakeLock>;
export function wire({
  free = true,
  snapshotStart = true,
  files = [],
  cached = false,
  manual = false,
  graceMs = undefined,
  canInterrupt = true,
  transport = undefined,
}: Wiring = {}) {
  client = new FakeTransport();
  store = fakeStore(files);
  lock = fakeLock(free);
  client.isCached = cached;

  connectFiles(store as unknown as Parameters<typeof connectFiles>[0], {
    persist: async () => true,
    persisted: async () => true,
  });

  engine.connectRun(handlers);
  engine.connectEngine({ client: transport ?? client, lock, snapshotStart, manual, graceMs, canInterrupt });
}
export function setUp(opts: Wiring = {}) {
  checkDrops("of the wiring that is replaced");
  wire(opts);
}

/** A computed signal takes no assignment, so it is left out. */
const initial = new Map<string, unknown>();
const writables = Object.entries(S).filter(([, v]) => {
  const proto = v !== null && typeof v === "object" ? Object.getPrototypeOf(v) : null;
  return proto && "peek" in proto && Object.getOwnPropertyDescriptor(proto, "value")?.set !== undefined;
}) as [string, Signal<unknown>][];
for (const [name, signal] of writables) initial.set(name, structuredClone(signal.peek()));

/** A signal added to a state module is reset too. */
export function resetState() {
  stored.clear();
  dropsWanted = [];
  wire(); // not opened, so nothing of the last test's can act

  handlers.engineGone();
  for (const [name, signal] of writables) signal.value = structuredClone(initial.get(name));
  S.setLayout("desktop");
  S.holdToast(true); // no toast timer left over
  for (const t of D.tabs.value) D.close(t.path);
  clearLog();
}

/** There should be none: view() lists each field. */
const ticketed = new Set<EngineStateName>();
S.engine.subscribe((st) => {
  if ("ticket" in st) ticketed.add(st.s);
});

/** Call it once at the top of a file. */
export function useWiring() {
  beforeEach(resetState);
  afterEach(() => {
    const leaked = [...ticketed];
    ticketed.clear();
    assert.deepEqual(leaked, [], "the engine signal's values that had a ticket key");
    checkDrops("at the end of the test");
  });
}
export async function heard() {
  await sleep(70);
  return S.announce.value;
}

export async function load(opts?: Wiring) {
  setUp(opts);
  engine.open();
  await tick();
}
/** A worker that starts: from `downloading`, the download completes; from `starting-list`, the list arrives. */
export async function begin() {
  if (S.engine.value.s === "downloading") client.dl.done.resolve(DONE);
  else client.buildFetch.resolve(BUILD);
  await tick();
  state("starting-worker");
}
export async function readyEngine(opts?: Wiring) {
  await load({ cached: true, ...opts });
  await begin();
  client.worker.reply({ type: "started" });
  state("ready");
}
