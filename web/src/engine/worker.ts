// The engine's Web Worker: Python, dofile, and the user's files in /work. It answers the page's ops, one answer each.
//
// Python does one thing at a time, so the ops wait in a queue. Two of them skip it. `graphics` only takes note of
// something. `boot` is the second half of the start: `mount`, in the queue, starts Python and copies in the files, and
// then `boot` loads the engine beside the queue, so that the page's changes to the files are taken meanwhile. An op
// that needs the engine waits for `booted` when its turn comes.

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
  // the Node tests' stand-in for the store
  var dofileStore: MirrorStore | undefined;
}
// The DOM types make `self` a Window, which has no postMessage(message, transfer).
declare const self: Window & typeof globalThis & { postMessage(message: unknown, transfer: Transferable[]): void };

let py: SnapshotPy;
let errnoCodes: Record<string, number> | undefined; // read once, as a dead `py` throws at any name
let browser: Browser;
let interrupt: Int32Array | null = null;
let snapshotStart = false;
let mirror: WorkMirror | undefined;
let resultsRunId = 0; // the run that made the results the engine has now

const stage = (id: Stage) => self.postMessage({ stage: id });

const errorForPage = (e: unknown) => pageError(e, errnoCodes);

/** After a fatal error (a WebAssembly trap, no memory for the interpreter) every public name of `py` throws. */
function pythonDied(): boolean {
  try {
    void py?.ERRNO_CODES;
    return false;
  } catch {
    return true;
  }
}

/**
 * Thrown again outside any op, the error reaches the page as a crash; in its own task, so an op's answer goes first.
 */
function crashIfDied(e: unknown): boolean {
  const died = pythonDied();
  if (died) {
    setTimeout(() => {
      throw e;
    }, 0);
  }
  return died;
}

function sayOutOfStep() {
  const outOfStep = mirror?.takeOutOfStep();
  if (outOfStep) self.postMessage({ folderError: outOfStep });
}

let bootDone: { resolve: () => void; reject: (e: unknown) => void };
const booted = new Promise<void>((resolve, reject) => {
  bootDone = { resolve, reject };
});
booted.catch(() => {}); // the page hears of it in boot's own answer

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

const startup: Partial<Startup> = {};

const table: OpTable = {
  mount: {
    queued: true,
    async handle(args) {
      snapshotStart = Boolean(args.snapshot);
      const python = await startPython(args, stage, startup);
      py = python.py;
      errnoCodes = py.ERRNO_CODES;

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
      graphics.startupAnswered();
      return startup as Startup; // complete: the page asks only after boot's answer
    },
  },
  run: {
    queued: true,
    arrived() {
      graphics.runArrived();
    },
    async handle({ code, fresh_locals, plot_theme }, id) {
      try {
        await booted;
        graphics.runStarts();

        // counted before the engine runs: a run that fails later has still changed e() and r()
        const resultsId = ++resultsRunId;
        const result = await runNow({ code, fresh_locals, plot_theme }, id);
        if (result.results) result.results.runId = resultsId;
        return result;
      } finally {
        graphics.runEnded();
      }
    },
  },
  graphics: {
    queued: false,
    handle() {
      graphics.pageWrote();
    },
  },
  // undefined becomes Python's None; null would become JsNull
  describe: {
    queued: true,
    async handle({ vars, offset = 0, limit }) {
      await booted;
      return JSON.parse(browser.describe(vars, offset, limit));
    },
  },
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
      // a run ahead of this op in the queue has made newer results
      if (runId !== resultsRunId) return { changed: true };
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
  memory: {
    queued: true,
    async handle() {
      await booted;
      return { ...JSON.parse(browser.memory()), heap_bytes: py._module.HEAPU8.length };
    },
  },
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
  sync: {
    queued: true,
    async handle() {
      await mirror?.sync();
    },
  },
};

/** undefined turns the buffer off, which Pyodide's type does not say. */
function setInterruptBuffer(buffer: Int32Array | null) {
  (py.setInterruptBuffer as (b: Int32Array | undefined) => void)(buffer ?? undefined);
}

async function runNow({ code, fresh_locals, plot_theme }: { code: string } & RunOptions, id: number) {
  {
    const before = mirror!.beforeRun();
    const t0 = performance.now();

    // Only during the run. A Break pressed while the run still waited in the queue is then read by the run, not dropped
    // by the op before it.
    setInterruptBuffer(interrupt);

    let result: RunResult;
    try {
      let text: string;
      try {
        text = browser.run(code, true, fresh_locals === true, plot_theme ?? undefined, (log) =>
          self.postMessage({ id, log }),
        );
      } finally {
        // on a dead Python this throws, and would hide the error that ended it
        if (!pythonDied()) setInterruptBuffer(null);
      }

      result = JSON.parse(text);
    } catch (e) {
      throw await saveFailedRun(before, e);
    }

    const t1 = performance.now();
    Object.assign(result, await mirror!.saveRun(before));

    const k = result.timing;
    if (k)
      result.timing = { ...k, parse: (t1 - t0) / 1000 - k.engine - k.encode, save: (performance.now() - t1) / 1000 };
    return result;
  }
}

const CRASHED = "the engine crashed during the run, so your stored files are as they were before it";

/** Saves what the run wrote before it failed. Not when Python died: a file may then be half written. */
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

// The page's own error event does not have the thrown value, so the worker reports it.
self.onerror = (_message, _source, _line, _column, thrown) => {
  if (thrown == null) return false; // the page's onerror hears of it
  // Before the post: the page ends this worker on that message, and WebKit with an inspector open (Playwright's too)
  // crashes the page when a worker ends inside a console call.
  console.error("[dofile] uncaught in the worker", thrown);
  self.postMessage({ uncaught: errorForPage(thrown) });
  return true; // so the page's onerror does not fire as well
};

export { table };
