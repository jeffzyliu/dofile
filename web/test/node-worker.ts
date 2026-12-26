// Runs worker.ts in a Node worker thread with the Web Worker globals it uses (self, postMessage, onmessage).
// The file store, one of two ways (workerData):
//   storePort: the test's own store, reached through this port. The database then lives in the test's thread, as it is
//     shared between a page and its worker in a browser: the test can change files while this thread is busy in a run.
//   otherwise: an in-memory IndexedDB of this thread's own (fake-indexeddb), which worker.ts opens itself. With
//     oldDatabase, a database as Emscripten's IDBFS left it ("/work") is made first; {harness: "databases"} reports
//     what is there afterwards.

import { registerHooks } from "node:module";
import { format } from "node:util";
import type { Transferable as NodeTransferable } from "node:worker_threads";
import { parentPort, workerData } from "node:worker_threads";

globalThis.self = globalThis as typeof globalThis.self;
globalThis.postMessage = ((message: unknown, transfer: NodeTransferable[]) =>
  parentPort!.postMessage(message, transfer)) as typeof globalThis.postMessage;
// as a Web Worker's: an uncaught error goes to `onerror`, and ends the thread only when that does not handle it
process.on("uncaughtException", (e) => {
  if (globalThis.onerror?.(e?.message, "", 0, 0, e) !== true) throw e;
});

const OLD = {
  name: "/work",
  version: 21,
  store: "FILE_DATA",
  key: "/work/old.do",
  record: { timestamp: new Date(1700000000000), mode: 33206, contents: new TextEncoder().encode("display 1\n") },
};
const request = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

if (workerData.storePort) {
  const port = workerData.storePort;
  const waiting = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();
  let n = 0;
  port.on(
    "message",
    ({ n, result, error }: { n: number; result: unknown; error?: { name: string; message: string } }) => {
      const { resolve, reject } = waiting.get(n)!;
      waiting.delete(n);
      error ? reject(Object.assign(new Error(error.message), { name: error.name })) : resolve(result);
    },
  );
  const remote =
    (method: string) =>
    (...args: unknown[]) =>
      new Promise((resolve, reject) => {
        waiting.set(++n, { resolve, reject });
        port.postMessage({ n, method, args });
      });
  globalThis.dofileStore = Object.fromEntries(
    ["takeAll", "applyRun"].map((m) => [m, remote(m)]),
  ) as unknown as typeof globalThis.dofileStore;
} else if (!workerData.noDatabase) {
  // noDatabase: no IndexedDB at all, as in a browser that refuses storage
  await import("fake-indexeddb/auto");
  if (workerData.oldDatabase) {
    const open = indexedDB.open(OLD.name, OLD.version);
    open.onupgradeneeded = () =>
      open.result.createObjectStore(OLD.store).createIndex("timestamp", "timestamp", { unique: false });
    const db = await request(open);
    await request(db.transaction(OLD.store, "readwrite").objectStore(OLD.store).put(OLD.record, OLD.key));
    db.close();
  }
}

async function databases() {
  const out: Record<string, { version: number | undefined; stores: Record<string, [IDBValidKey, unknown][]> }> = {};

  for (const { name, version } of await indexedDB.databases()) {
    const db = await request(indexedDB.open(name!));
    const stores: Record<string, [IDBValidKey, unknown][]> = {};
    for (const s of db.objectStoreNames) {
      const t = db.transaction(s, "readonly").objectStore(s);
      const [keys, values] = [await request(t.getAllKeys()), await request(t.getAll())];
      stores[s] = keys.map((k, i): [IDBValidKey, unknown] => [k, values[i]]);
    }
    db.close();
    out[name!] = { version, stores };
  }
  return out;
}

parentPort!.on("message", async (data) => {
  if (data?.harness === "databases") return parentPort!.postMessage({ harness: await databases() });
  (globalThis.onmessage as ((event: MessageEvent) => void) | null)?.({ data } as MessageEvent);
});
if (workerData.console) {
  // the thread's console lines go to the test, stamped on the clock both threads share, instead of to the output
  for (const level of ["log", "info", "warn", "error"] as const)
    console[level] = (...args: unknown[]) =>
      parentPort!.postMessage({
        workerConsole: { level, text: format(...args), at: performance.timeOrigin + performance.now() },
      });
}
if (workerData.served) {
  // Node imports no http: URL: a module from the folder the test serves is imported from the folder itself
  const { url, dir } = workerData.served as { url: string; dir: string };
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (!specifier.startsWith(url)) return nextResolve(specifier, context);
      return { url: new URL(specifier.slice(url.length), dir).href, shortCircuit: true };
    },
  });
}
if (workerData.failParse) {
  // a JSON text with this in it does not parse: the op that reads it fails after the engine ran (a result the worker
  // cannot read back)
  const parse = JSON.parse;
  JSON.parse = (text: string, reviver?: Parameters<typeof JSON.parse>[1]) => {
    if (typeof text === "string" && text.includes(workerData.failParse)) throw new SyntaxError("unreadable result");
    return parse(text, reviver);
  };
}
if (workerData.dieOn) {
  // a log chunk with this in it ends Python as a WebAssembly trap does: Pyodide reads the thrown value's
  // `pyodide_fatal_error` while Python waits, and what that read throws leaves Python by no way it knows (fatal)
  const post = globalThis.postMessage as (message: unknown, transfer: Transferable[]) => void;
  globalThis.postMessage = ((message: { log?: string }, transfer: Transferable[]) => {
    if (!message.log?.includes(workerData.dieOn)) return post(message, transfer);
    throw {
      get pyodide_fatal_error() {
        throw new WebAssembly.RuntimeError("unreachable");
      },
    };
  }) as typeof globalThis.postMessage;
}
if (workerData.waits) {
  // each Atomics.wait that ran to its time limit is counted in word 0 of this buffer: a graph waiting for the part
  // pauses so in slices, where one that spins never waits
  const timedOutCount = new Int32Array(workerData.waits as SharedArrayBuffer);
  const wait = Atomics.wait;
  Atomics.wait = ((...args: Parameters<typeof Atomics.wait>) => {
    const result = wait(...args);
    if (result === "timed-out") Atomics.add(timedOutCount, 0, 1);
    return result;
  }) as typeof Atomics.wait;
}
await import(workerData.script);
