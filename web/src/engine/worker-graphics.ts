// The worker's side of the graphics part (docs/lazy-matplotlib.md): unpack it, write it, import it, while Python is
// idle or when a graph needs it. What to do next is decided by the pure functions in lazy-part.ts.

import type { FromWorker, SnapshotFile } from "./types.ts";

import type { LandedPart, PartRead, PartWork } from "./lazy-part.ts";
import { IDLE_MS, idleStep, nativeGate, partRegion, readPart, useNative, waitStep } from "./lazy-part.ts";
import type { SeqRead, SeqRegion } from "./seqlock.ts";
import { waitSeq } from "./seqlock.ts";
import type { SnapshotPy } from "./snapshot.ts";
import { hasNativeBrotli, unpackNative, unpackSteps, writeGraphics } from "./snapshot.ts";
import type { Browser, GraphicsArgs, PartSource } from "./worker-boot.ts";
import { secondsSince } from "./worker-boot.ts";

/** The part (up to 33 MB) is copied out of the shared buffer to be read, and a phone may not have the memory. */
class ReadFailed extends Error {}

// the warm-up imports the three heavy modules one at a time (browser.py, warm_graphics), then in batches
const HEAVY_WARM_MODULES = 3;
const WARM_BATCH = 20;
const UNPACK_STEP_BYTES = 256 << 10; // about 0.12 s a step on an iPhone

/** `copy` says which fetch of the part the bytes came from, so damage is blamed on the right one. */
type Unpack =
  | { phase: "none" }
  // in the browser's own decoder, off this thread; a graph that cannot wait for it moves on to `unpacking`
  | { phase: "native"; copy: number }
  | { phase: "unpacking"; copy: number; steps: Generator<number, Uint8Array, void>; t0: number; longest: number }
  | { phase: "unpacked"; copy: number; raw: Uint8Array; secs: number; decoder: "wasm" | "native"; longest: number }
  | { phase: "written"; copy: number }
  // at: the next module to import
  | { phase: "warming"; copy: number; at: number; t0: number; longest: number }
  | { phase: "warmed" };

type GraphicsEnv = {
  py: () => SnapshotPy;
  browser: () => Browser;
  interrupt: () => Int32Array | null;
  errorOf: (e: unknown) => { message: string };
  post: (message: FromWorker) => void;
};

export function graphicsWorker(env: GraphicsEnv) {
  const rec = {
    source: { snapshotURL: "", built: 0, brotliWasm: null, brotliMode: undefined } as PartSource,
    // region null: boot wrote the part
    part: null as { file: SnapshotFile; region: SeqRegion | null } | null,
    started: false,
    runsInFlight: 0, // counted as they arrive, not when the queue reaches them
    idleSince: 0,
    timer: 0 as ReturnType<typeof setTimeout> | 0,
    unpack: { phase: "none" } as Unpack,
    nativeRunning: false, // even when `unpack` has moved on
    nativeFailedOn: null as number | null, // a copy
    damage: null as { copy: number; why: string; said: boolean } | null,
    // askedOn: the copy a graph asked to have fetched again
    run: { askedOn: null as number | null, writtenAt: 0 },
  };

  const work = (): PartWork => ({
    started: rec.started,
    phase: rec.unpack.phase,
    nativeRunning: rec.nativeRunning,
    damagedOn: rec.damage?.copy ?? null,
    useNative: (copy) => useNative(rec.source.brotliMode, hasNativeBrotli(), rec.nativeFailedOn, copy),
    file: rec.part!.file,
  });

  const written = () => ["written", "warming", "warmed"].includes(rec.unpack.phase);

  function readGraphics(waitMs: number, withBytes: boolean): SeqRead<PartRead> {
    try {
      return readPart(rec.part!.region!, waitMs, { withBytes });
    } catch (e) {
      throw new ReadFailed(env.errorOf(e).message);
    }
  }

  // Not damage: the part is still there, and the next graph or idle step reads it again.
  function readFailed(e: ReadFailed): string {
    const why = `the graphics files could not be read (${e.message}); they are read again when next needed`;
    console.warn(`[dofile] ${why}`);
    return why;
  }

  // The page fetches the part again. The damage is kept with its copy, so that a graph can say why it failed and the
  // same copy is not unpacked twice.
  function dropDamaged(e: unknown): string {
    const why = `the graphics files arrived damaged (${env.errorOf(e).message}); they are fetched again when next needed`;
    rec.damage = { copy: "copy" in rec.unpack ? rec.unpack.copy : -1, why, said: false };
    if (rec.unpack.phase === "unpacking" || rec.unpack.phase === "unpacked") rec.unpack = { phase: "none" };
    env.post({ graphics: "damaged", copy: rec.damage.copy });
    console.warn(`[dofile] ${why}`);
    return why;
  }

  function unpackStep(from?: LandedPart) {
    if (rec.unpack.phase !== "unpacking") {
      rec.unpack = {
        phase: "unpacking",
        copy: from!.copy,
        steps: unpackSteps(rec.source.brotliWasm!, from!.bytes!, rec.part!.file, UNPACK_STEP_BYTES),
        t0: performance.now(),
        longest: 0,
      };
    }

    const u = rec.unpack;
    const t = performance.now();
    const r = u.steps.next();
    u.longest = Math.max(u.longest, secondsSince(t));

    if (r.done) {
      rec.unpack = {
        phase: "unpacked",
        copy: u.copy,
        raw: r.value,
        secs: secondsSince(u.t0),
        decoder: "wasm",
        longest: u.longest,
      };
    }
  }

  function writeUnpacked(where: string) {
    const d = rec.unpack as Extract<Unpack, { phase: "unpacked" }>;
    const tWrite = performance.now();
    const n = writeGraphics(env.py(), d.raw);
    rec.unpack = { phase: "written", copy: d.copy };
    console.info(
      `[dofile] graphics part: written ${where} (unpack (${d.decoder}) ${d.secs.toFixed(2)}s, longest step ${d.longest.toFixed(2)}s; write ${n} files ${secondsSince(tWrite).toFixed(2)}s)`,
    );
  }

  /**
   * Python calls this while a graph waits, so it blocks. "" means the files are there; "pending" and "break" (the
   * visitor pressed Break) are what they say; anything else is why the graph cannot be drawn.
   */
  function waitGraphics(ms: number): string {
    if (written()) return "";

    const interrupt = env.interrupt();
    for (;;) {
      let read = { seq: 0, busy: true } as SeqRead<PartRead>;
      try {
        const step = waitStep(
          {
            interrupted: Boolean(interrupt && Atomics.load(interrupt, 0) !== 0),
            unpacked: rec.unpack.phase === "unpacked",
            unpacking: rec.unpack.phase === "unpacking",
            askedOn: rec.run.askedOn,
            damage: rec.damage,
          },
          () => (read = readGraphics(ms, true)),
        );
        if (typeof step === "object") return step.giveUp;
        switch (step) {
          case "break":
            Atomics.store(interrupt!, 0, 0);
            return "break";
          case "write":
            writeUnpacked("in a run");
            rec.run.writtenAt = performance.now();
            return "";
          case "unpack-more":
            unpackStep();
            continue;
          case "unpack":
            if ("value" in read && read.value.state === "landed") unpackStep(read.value);
            continue;
          case "say":
            rec.damage!.said = true;
            return rec.damage!.why;
          case "ask-again":
            if ("value" in read) {
              rec.run.askedOn = read.value.copy;
              env.post({ graphics: "again", copy: read.value.copy });
            }
            waitSeq(rec.part!.region!, read.seq, ms);
            return "pending";
          // on the counter, not the state: a whole retry may end in the state it began from
          case "wait":
            waitSeq(rec.part!.region!, read.seq, ms);
            return "pending";
        }
      } catch (e) {
        if (e instanceof ReadFailed) return readFailed(e);
        const why = dropDamaged(e);
        rec.damage!.said = true; // by this graph; the next one waits for the fresh copy
        return why;
      }
    }
  }

  // The browser's decoder starts as soon as the part is here. A graph that comes meanwhile cannot use its result: it
  // blocks this thread, so the promise never arrives. It unpacks with brotli-wasm instead, and the decoder's result is
  // dropped.
  function nativeSoon() {
    if (!rec.part || !nativeGate(work(), () => readGraphics(0, false))) return;
    setTimeout(startNative, 0); // not inside the answer to `startup`
  }

  function startNative() {
    let landed: LandedPart | null | undefined;
    try {
      landed = rec.part && nativeGate(work(), () => readGraphics(0, true));
    } catch (e) {
      // nothing is above this to catch it: a throw would end the worker
      if (e instanceof ReadFailed) return void readFailed(e);
      throw e;
    }

    if (!landed) return;

    const { copy } = landed;
    rec.unpack = { phase: "native", copy };
    rec.nativeRunning = true;
    const still = () => rec.unpack.phase === "native" && rec.unpack.copy === copy;
    const t0 = performance.now();

    unpackNative(landed.bytes!, rec.part!.file.raw)
      .then(
        (raw) => {
          if (still()) {
            rec.unpack = { phase: "unpacked", copy, raw, secs: secondsSince(t0), decoder: "native", longest: 0 };
          }
        },
        (e) => {
          console.warn(`[dofile] graphics part: native brotli failed (${e?.message ?? e}); using brotli-wasm`);

          // brotli-wasm tries next, and says whether the copy is damaged
          rec.nativeFailedOn = copy;
          if (still()) rec.unpack = { phase: "none" };
        },
      )
      .finally(() => {
        rec.nativeRunning = false;
        idleSoon(0);
      });
  }

  function idleSoon(delay = Math.max(0, rec.idleSince + IDLE_MS - performance.now())) {
    if (!rec.started || !rec.part || rec.timer || rec.nativeRunning || rec.unpack.phase === "warmed") return;
    rec.timer = setTimeout(runIdleStep, delay);
  }

  function runIdleStep() {
    rec.timer = 0;
    const t = performance.now();
    let read = { seq: 0, busy: true } as SeqRead<PartRead>;

    try {
      const step = idleStep(
        { ...work(), runsInFlight: rec.runsInFlight, idleFor: t - rec.idleSince },
        () => (read = readGraphics(0, true)),
      );
      switch (step) {
        // whatever ends this (the run's end, the page's next write) calls idleSoon again
        case "run":
        case "none":
          return;
        case "later":
          return idleSoon();
        case "write":
          writeUnpacked("while idle");
          env.browser().graphics_written();
          break;
        case "unpack-more":
          unpackStep();
          break;
        case "native":
          return startNative();
        case "unpack":
          if ("value" in read && read.value.state === "landed") unpackStep(read.value);
          break;
        case "warm":
          warmStep(t);
          break;
      }
    } catch (e) {
      if (e instanceof ReadFailed) readFailed(e);
      else dropDamaged(e);
      return;
    }

    idleSoon(0);
  }

  function warmStep(t: number) {
    const u = rec.unpack as Extract<Unpack, { phase: "written" | "warming" }>;
    const w =
      u.phase === "warming" ? u : { phase: "warming" as const, copy: u.copy, at: 0, t0: performance.now(), longest: 0 };
    rec.unpack = w;

    try {
      w.at = env.browser().warm_graphics(w.at, w.at < HEAVY_WARM_MODULES ? 1 : WARM_BATCH);
    } catch (e) {
      // not damage: a real import error shows in the graph that needs the module
      console.warn(`[dofile] graphics part: warm-up stopped (${env.errorOf(e).message})`);
      rec.unpack = { phase: "warmed" };
      return;
    }

    w.longest = Math.max(w.longest, secondsSince(t));
    if (w.at < 0) {
      console.info(
        `[dofile] graphics part: warmed (imported) in ${secondsSince(w.t0).toFixed(2)}s, longest step ${w.longest.toFixed(2)}s`,
      );
      rec.unpack = { phase: "warmed" };
    }
  }

  return {
    mounted(source: PartSource) {
      rec.source = source;
    },
    bootHooks() {
      return {
        part: rec.source,
        partWritten(graphics: GraphicsArgs) {
          rec.part = { file: graphics.file, region: null };
          rec.unpack = { phase: "written", copy: 0 };
        },
        lazyGraphics(browser: Browser, graphics: GraphicsArgs, sab: SharedArrayBuffer) {
          rec.part = { file: graphics.file, region: partRegion(sab) };
          browser.lazy_graphics(waitGraphics);
        },
      };
    },
    startupAnswered() {
      rec.started = true;
      rec.idleSince = performance.now();
      nativeSoon();
      idleSoon();
    },
    runArrived() {
      rec.runsInFlight++;
    },
    runStarts() {
      rec.run.askedOn = null;
    },
    runEnded() {
      if (rec.run.writtenAt) {
        console.info(
          `[dofile] graphics part: in the run, after the write: import and draw ${secondsSince(rec.run.writtenAt).toFixed(2)}s`,
        );
        rec.run.writtenAt = 0;
      }

      rec.runsInFlight--;
      rec.idleSince = performance.now();
      nativeSoon();
      idleSoon();
    },
    pageWrote() {
      nativeSoon();
      idleSoon();
    },
  };
}
