// The engine's Web Worker: Pyodide, the dofile wheel, and the user's files in /work (an in-memory folder kept by
// work-mirror.ts; the files live in store.ts). Protocol: types.ts (Ops, ToWorker, FromWorker); the page's side is
// client.ts. One op at a time; `boot` and `graphics` run outside the queue. A new op gets an entry in `table` (its type,
// OpTable in worker-dispatch.ts, comes from Ops).

import type { About, FileInfo, RunOptions, RunResult, SavedRun, Stage, Startup, ToWorker } from "./types.ts";
import { BROWSE_ROWS } from "./types.ts";

import type { SnapshotPy } from "./snapshot.ts";
import { openStore } from "./store.ts";
import type { MirrorStore } from "./work-mirror.ts";
import { WorkMirror } from "./work-mirror.ts";
import type { Browser } from "./worker-boot.ts";
import { secondsSince, startEngine, startPython } from "./worker-boot.ts";
import type { OpTable } from "./worker-dispatch.ts";
import { dispatcher, errorForPage as pageError } from "./worker-dispatch.ts";
import { graphicsWorker } from "./worker-graphics.ts";

declare global {
  var dofileStore: MirrorStore | undefined; // in the Node tests, a stand-in for the store (test/node-worker.ts)
}
// The DOM types make `self` a Window, which has no postMessage(message, transfer).
declare const self: Window & typeof globalThis & { postMessage(message: unknown, transfer: Transferable[]): void };

let py: SnapshotPy;
let errnoCodes: Record<string, number> | undefined; // py's, read once: reading a name of a dead `py` throws
let browser: Browser;
let interrupt: Int32Array | null = null;
let snapshotStart = false;
let mirror: WorkMirror | undefined; // /work: made in mount, once Pyodide is there
let resultsRunId = 0; // the run that made the engine's results now: counted as each run starts

const stage = (id: Stage) => self.postMessage({ stage: id });

const errorForPage = (e: unknown) => pageError(e, errnoCodes);

/** After a fatal error (a WebAssembly trap, no memory for the interpreter) every public name of `py` throws when read. */
function pythonDied(): boolean {
  try {
    void py?.ERRNO_CODES;
    return false;
  } catch {
    return true;
  }
}

/** Python died, by `e` or before it: thrown again outside any op, it reaches the page as a crash of the worker, which
 *  the page then replaces. In a task of its own, so an op's answer goes first. */
function crashIfDied(e: unknown): boolean {
  const died = pythonDied();
  if (died) {
    setTimeout(() => {
      throw e;
    }, 0);
  }
  return died;
}

/** /work fell out of step with the store in a run: said after its answer, so the page keeps its result. */
function sayOutOfStep() {
  const outOfStep = mirror?.takeOutOfStep();
  if (outOfStep) self.postMessage({ folderError: outOfStep });
}

// Starting is two steps so the page can show the user's files early. `mount` is an ordinary queued op, so every `sync`
// posted after it waits for it. `boot` runs outside the queue, so `sync`, `files` and `read` are answered while it
// loads; the ops that need the engine (run, describe, matrix) wait for it.
let bootDone: { resolve: () => void; reject: (e: unknown) => void };
const booted = new Promise<void>((resolve, reject) => {
  bootDone = { resolve, reject };
});
booted.catch(() => {}); // the error reaches the page through boot's own answer

// ---- a lazy snapshot's graphics part: its record and its work are in worker-graphics.ts ----
const graphics = graphicsWorker({
  py: () => py,
  browser: () => browser,
  interrupt: () => interrupt,
  errorOf(e) {
    crashIfDied(e); // the idle steps run outside any op
    return errorForPage(e);
  },
  post: (message) => self.postMessage(message),
});

// Where the start's time went, in seconds, for the page's status line (the "startup" op). storeError: the files could
// not be copied from the store, so the engine runs and nothing it writes is kept.
const startup: Partial<Startup> = {};

// Each op's entry: the lifecycle ops, then the read ops, then the journal's (the three sets of Ops, types.ts).
const table: OpTable = {
  mount: {
    queued: true,
    async handle(args) {
      snapshotStart = Boolean(args.snapshot);
      const python = await startPython(args, stage, startup);
      py = python.py;
      errnoCodes = py.ERRNO_CODES;
      // mount's `brotli`: "wasm" forces brotli-wasm
      graphics.mounted({
        snapshotURL: args.snapshot ?? "",
        built: args.built ?? 0,
        brotliWasm: python.brotli,
        brotliMode: args.brotli,
      });
      mirror = new WorkMirror(py.FS, py.PATH, errorForPage);
      const tFiles = performance.now();
      stage("files");
      await mirror.copyStore(() => self.dofileStore ?? openStore());
      startup.filesS = secondsSince(tFiles);
      if (mirror.storeError) startup.storeError = mirror.storeError;
    },
  },
  // Outside the queue (see `booted`); its answer settles `booted`.
  // wheel: URL or {name, bytes}; extraWheels: the same, installed with it; interruptBuffer: Int32Array or null
  boot: {
    queued: false,
    async handle(args) {
      interrupt = args.interruptBuffer ?? null;
      let about: About;
      ({ browser, about } = await startEngine(py, args, {
        snapshotStart,
        stage,
        startup,
        ...graphics.bootHooks(),
      }));
      return about;
    },
    answered(failed, error) {
      if (failed) bootDone.reject(error);
      else bootDone.resolve();
    },
  },
  startup: {
    queued: true,
    async handle() {
      graphics.startupAnswered(); // the part's work may begin
      // mode, filesS and engineS are set by now: the page asks only after boot's answer
      return startup as Startup;
    },
  },
  // {id, log} chunks go to the page while the run prints.
  run: {
    queued: true,
    arrived() {
      graphics.runArrived();
    },
    async handle({ code, fresh_locals, plot_theme }, id) {
      try {
        await booted;
        graphics.runStarts();
        // counted before the engine runs: a run whose op fails after it ran changed e() and r() too
        const resultsId = ++resultsRunId;
        const result = await runNow({ code, fresh_locals, plot_theme }, id);
        if (result.results) result.results.runId = resultsId;
        return result;
      } finally {
        graphics.runEnded();
      }
    },
  },
  // the page's graphics part landed, failed, or is fetched again. Outside the queue: it only notes the part, so a run
  // sent after it does not wait for it
  graphics: {
    queued: false,
    handle() {
      graphics.pageWrote();
    },
  },
  // undefined becomes Python's None (null would become JsNull)
  describe: {
    queued: true,
    async handle({ vars, offset = 0, limit }) {
      await booted;
      return JSON.parse(browser.describe(vars, offset, limit));
    },
  },
  // a .dta in /work, without loading it
  describe_file: {
    queued: true,
    async handle({ path }) {
      await booted;
      mirror!.pathInRoot(path);
      return JSON.parse(browser.describe_file(path));
    },
  },
  matrix: {
    queued: true,
    async handle({ name, runId }) {
      await booted;
      if (runId !== resultsRunId) return { changed: true }; // the ops run in order: a run ahead of this one made newer results
      return JSON.parse(browser.matrix(name));
    },
  },
  macros: {
    queued: true,
    async handle() {
      await booted;
      return JSON.parse(browser.macros());
    },
  },
  browse: {
    queued: true,
    async handle({ vars, offset, limit }) {
      await booted;
      return JSON.parse(browser.browse(vars ?? undefined, offset ?? 0, limit ?? BROWSE_ROWS));
    },
  },
  // heap_bytes: the size of this worker's WebAssembly memory
  memory: {
    queued: true,
    async handle() {
      await booted;
      return { ...JSON.parse(browser.memory()), heap_bytes: py._module.HEAPU8.length };
    },
  },
  // views of /work, for the tests: the page lists and reads the store
  files: {
    queued: true,
    handle() {
      return mirror!.walk();
    },
  },
  read: {
    queued: true,
    handle({ path }) {
      return py.FS.readFile(mirror!.pathInRoot(path));
    },
  },
  // no mirror (before mount, or after one that failed): no store either, so nothing to take
  sync: {
    queued: true,
    async handle() {
      await mirror?.sync();
    },
  },
};

/** Pyodide's type takes only a TypedArray; undefined turns its reading of the buffer off (its docs). */
function setInterruptBuffer(buffer: Int32Array | null) {
  (py.setInterruptBuffer as (b: Int32Array | undefined) => void)(buffer ?? undefined);
}

async function runNow({ code, fresh_locals, plot_theme }: { code: string } & RunOptions, id: number) {
  {
    const before = mirror!.beforeRun();
    const t0 = performance.now();
    // Positional: a plain Pyodide call passes no keyword arguments; undefined (not null) is Python's None.
    // Python reads the buffer only during a run: a Break pressed while an op ahead of the run was answered waits there
    // for it (Python would take it as no run's and drop it), and the page clears it when it sends a run
    setInterruptBuffer(interrupt);
    let result: RunResult;
    try {
      let text: string;
      try {
        text = browser.run(code, true, fresh_locals === true, plot_theme ?? undefined, (log) =>
          self.postMessage({ id, log }),
        );
      } finally {
        if (!pythonDied()) setInterruptBuffer(null); // it would throw, in place of the error that ended Python
      }
      result = JSON.parse(text);
    } catch (e) {
      throw await saveFailedRun(before, e);
    }
    const t1 = performance.now();
    Object.assign(result, await mirror!.saveRun(before));
    // The Python side gave engine and encode; save is writing the run's files to the store.
    const k = result.timing;
    if (k)
      result.timing = { ...k, parse: (t1 - t0) / 1000 - k.engine - k.encode, save: (performance.now() - t1) / 1000 };
    return result;
  }
}

const CRASHED = "the engine crashed during the run, so your stored files are as they were before it";

/** A run whose op failed: what it wrote is saved all the same, unless Python died. That may have been in the middle of a
 *  write or between two (a file emptied, then filled), so a file in /work may be half of what the run meant to write.
 *  @returns the error to answer with: `e`, with what was saved as its `saved` */
async function saveFailedRun(before: FileInfo[], e: unknown): Promise<unknown> {
  let saved: SavedRun = { files: [], skipped: [] };
  try {
    if (pythonDied()) saved.store_error = CRASHED;
    else saved = await mirror!.saveRun(before);
  } catch (why) {
    saved.store_error = errorForPage(why).message;
  }
  return Object.assign(e instanceof Object ? e : new Error(String(e)), { saved });
}

const dispatch = dispatcher(table, {
  post(message, transfer) {
    self.postMessage(message, transfer);
  },
  errorOf: errorForPage,
  afterResult: sayOutOfStep,
  afterError(e) {
    if (!crashIfDied(e)) sayOutOfStep();
  },
});
self.onmessage = ({ data }: MessageEvent<ToWorker>) => dispatch(data);

// An error thrown outside any op. Only here is the thrown value known: the page's ErrorEvent has `error` null.
self.onerror = (_message, _source, _line, _column, thrown) => {
  if (thrown == null) return false; // nothing more to say: the page's onerror hears of it
  // logged here because `true` keeps the browser from it, and before the post: the page ends this worker on that message,
  // and WebKit with an inspector open (Playwright's too) crashes the page when a worker ends inside a console call
  console.error("[dofile] uncaught in the worker", thrown);
  self.postMessage({ uncaught: errorForPage(thrown) });
  return true; // handled: the page's onerror does not fire as well
};

export { table };
