import { readFileSync } from "node:fs";
import type { TestContext } from "node:test";
import type { Transferable as NodeTransferable } from "node:worker_threads";
import { MessageChannel, Worker } from "node:worker_threads";

import type { Build, Op, PendingRow, RunOptions, RunResult } from "#engine/types.ts";

import type { Answer } from "#engine/machine.ts";

import type { Lifecycle } from "#engine/client.ts";
import type { FileStore } from "#engine/store.ts";

import { extraWheelsDir, wheels } from "../scripts/lib/wheels.ts";

const built = wheels(process.env.DOFILE_WHEEL_DIR);
export const wheel = { name: built.dofile, bytes: readFileSync(`${built.dir}/${built.dofile}`) };
export const extraWheels = built.extras.map((f) => ({ name: f, bytes: readFileSync(`${extraWheelsDir}/${f}`) }));

// Pass endWorkers to `after`: a live worker keeps the process from exiting, and a failing test skips its own
// terminate().
const started = new Set<Worker>();
export const endWorkers = () => {
  for (const w of started) w.terminate();
};

// Without `store` the thread has a database of its own and sees none of the test's changes. `failParse` and `dieOn` are
// matched against a JSON text and a log chunk: use a string that nothing else prints.
export function nodeWorker({
  store,
  oldDatabase = false,
  noDatabase = false,
  failParse,
  dieOn,
  onConsole,
  served,
  waits,
}: {
  store?: FileStore;
  oldDatabase?: boolean;
  noDatabase?: boolean;
  failParse?: string;
  dieOn?: string;
  onConsole?: (line: ConsoleLine) => void;
  served?: { url: string; dir: string };
  waits?: SharedArrayBuffer;
} = {}) {
  const channel = store && new MessageChannel();
  if (channel) {
    channel.port1.on(
      "message",
      async ({ n, method, args }: { n: number; method: "takeAll" | "applyRun"; args: any[] }) => {
        try {
          channel.port1.postMessage({
            n,
            result: await (store![method] as (...a: any[]) => Promise<unknown>)(...args),
          });
        } catch (e: any) {
          channel.port1.postMessage({ n, error: { name: e?.name, message: String(e?.message ?? e) } });
        }
      },
    );
    channel.port1.unref();
  }

  const w = new Worker(new URL("./node-worker.ts", import.meta.url), {
    workerData: {
      script: new URL("../src/engine/worker.ts", import.meta.url).href,
      storePort: channel?.port2,
      oldDatabase,
      noDatabase,
      failParse,
      dieOn,
      console: Boolean(onConsole),
      served,
      waits,
    },
    transferList: channel ? [channel.port2] : [],
  });

  started.add(w);
  const asks: ((what: unknown) => void)[] = [];
  const port = {
    postMessage: (m: unknown, t?: readonly NodeTransferable[]) => w.postMessage(m, t),
    onmessage: null as null | ((e: { data: any }) => void),
    onerror: null as null | ((e: unknown) => void),
    terminate: () => {
      channel?.port1.close();
      return w.terminate();
    },
    harness: (what: string) =>
      new Promise<any>((resolve) => {
        asks.push(resolve);
        w.postMessage({ harness: what });
      }),
  };

  w.on("message", (data) => {
    if (data?.harness) {
      asks.shift()!(data.harness);
    } else if (data?.workerConsole) {
      onConsole!(data.workerConsole);
    } else {
      port.onmessage?.({ data });
    }
  });
  w.on("error", (e) => port.onerror?.(e));
  return port as typeof port & globalThis.Worker;
}

export type ConsoleLine = { level: "log" | "info" | "warn" | "error"; text: string; at: number };

const numbers = new WeakMap<Lifecycle, number>();
export const live = (client: Lifecycle): number => numbers.get(client) ?? 0;
export async function startWorker(
  client: Lifecycle,
  build: Build | null = null,
  said: Answer<"start-worker">[] = [],
): Promise<void> {
  const n = live(client) + 1;
  numbers.set(client, n);
  return new Promise((resolve, reject) =>
    client.start(n, build, (answer) => {
      said.push(answer);
      if (answer.type === "started") {
        resolve();
      } else if (answer.type !== "stage") {
        reject(answer);
      }
    }),
  );
}
export const runOn = async (
  client: Lifecycle,
  code: string,
  { onLog = () => {}, ...options }: RunOptions & { onLog?: (text: string) => void } = {},
): Promise<RunResult> => client.run(live(client), { code, ...options }, onLog);

export type Message = { id: number; op: Op; args: any };
export type Post = (data: unknown) => void;
export type Script = (message: Message, post: Post, port: FakePort) => unknown;
export type FakePort = {
  onmessage: null | ((e: { data: unknown }) => void);
  onerror: null | ((e: unknown) => void);
  terminated: boolean;
  terminate(): void;
  postMessage(message: Message): void;
};
export function fakeWorker(script: Script) {
  const port: FakePort = {
    onmessage: null,
    onerror: null,
    terminated: false,
    terminate() {
      port.terminated = true;
    },
    postMessage(message) {
      setTimeout(() => script(message, (data) => port.onmessage?.({ data }), port), 1);
    },
  };
  return port as FakePort & globalThis.Worker;
}
export const starts = (message: Message, post: Post) => {
  if (message.op === "mount") {
    post({ id: message.id, result: undefined });
  } else if (message.op === "startup") {
    post({ id: message.id, result: { mode: "normal" } });
  } else if (message.op === "boot") {
    post({ id: message.id, result: { dofile: "test" } });
  } else {
    return false;
  }
  return true;
};

export const pendingRows = (store: FileStore) =>
  store.tx(
    ["pending"],
    "readonly",
    (t) =>
      new Promise<PendingRow[]>((resolve) => {
        const r = t.objectStore("pending").getAll();
        r.onsuccess = () => resolve(r.result);
      }),
  );

export function refuseWrites(t: TestContext) {
  const proto = IDBObjectStore.prototype;
  const put = proto.put;
  proto.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) {
    if (this.name === "data") throw new DOMException("the quota has been exceeded", "QuotaExceededError");
    return put.apply(this, args);
  };
  const undo = () => {
    proto.put = put;
  };
  t.after(undo);
  return undo;
}

// as a real quota error arrives: the requests are taken, one fails later, and the transaction aborts
export function abortWrites(t: TestContext) {
  const proto = IDBObjectStore.prototype;
  const put = proto.put;
  proto.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) {
    const request = put.apply(this, args);
    if (this.name === "data") this.add(new ArrayBuffer(1), args[1]);
    return request;
  };
  const undo = () => {
    proto.put = put;
  };
  t.after(undo);
  return undo;
}
