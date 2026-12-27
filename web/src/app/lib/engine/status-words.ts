import type { CrashCause, EngineStateName, FailReason, ResetKind, RunHead, Stage } from "#app/types.ts";
import { BREAK_GRACE_MS } from "#engine/types.ts";

import { megabytes } from "#app/lib/files/bytes.ts";
import { baseName } from "#app/lib/files/tree.ts";
import { linesWords } from "#app/lib/run/words.ts";
import type { Line } from "#engine/machine.ts";

type FailedAction = "browsers" | "try-again" | "reload" | "download-all";

export const GRACE_S = BREAK_GRACE_MS / 1000;
export const STOPPING_AFTER_S = 1;

export const secs = (s: number): string => (s < 10 ? `${s.toFixed(1)} s` : `${Math.round(s)} s`);
export const ofTotal = (received: number, total: number): string =>
  `${megabytes(received, 1)} of ${megabytes(total, 0)} MB`;

export const stageNow: Record<Stage, string> = {
  download: "Downloading the engine",
  unpack: "Unpacking the engine",
  python: "Starting Python",
  files: "Loading your files",
  packages: "Loading packages",
  engine: "Starting the engine",
};

export const stagesOf = (snapshotStart: boolean): Stage[] =>
  snapshotStart
    ? ["download", "unpack", "python", "files", "engine"]
    : ["download", "python", "files", "packages", "engine"];

export const stageStatus = Object.fromEntries(
  Object.entries(stageNow).map(([k, v]) => [k, v[0].toLowerCase() + v.slice(1)]),
) as Record<Stage, string>;

export const UPDATED = "dofile has a newer version on this site. Reload the page to use it.";

export const FAILED: Record<FailReason, string> = {
  "no-wasm": "This browser can't run the engine: it has no WebAssembly support. Try another browser.",
  download: "The engine didn't download completely. Check your connection, then try again.",
  memory: "There wasn't enough memory to start the engine. Close other tabs, then try again.",
  updated: UPDATED,
  unknown: "Something went wrong while starting the engine. Try again, or reload the page.",
};
export const FAILED_TWICE =
  "The engine failed twice while starting, so it won't try again by itself. Reload the page to try again.";

export const SAY: Record<Exclude<Line, { stage: Stage }>, string> = {
  ready: "Engine ready",
  reset: "Engine reset",
  "download-stopped": "Download stopped",
  failed: "The engine didn't start",
  "failed-twice": "The engine stopped after failing twice",
};

// Everything the dialog warns about comes from a run, so a ready engine that has run nothing resets without asking.
export const resetAsks = (state: EngineStateName, engineRuns: number): boolean => state !== "ready" || engineRuns > 0;

export const resetIn = (left: number): string =>
  left > 0 ? `In ${left} s the engine is reset:` : "The engine is being reset now:";

export function resetWords(
  kind: ResetKind,
  cause: CrashCause | null,
  reason: string,
  isolated: boolean,
): { head: string; rest: string } {
  const kept = "The data in memory is lost; your files are kept.";
  if (kind === "user") return { head: "You reset the engine.", rest: kept };

  if (kind === "break" && !isolated) {
    return {
      head: "Break reset the engine.",
      rest: `This page can't ask a run to stop, so Break resets it. ${kept}`,
    };
  }

  if (kind === "crash") {
    return {
      head:
        cause === "storage"
          ? "The browser closed the file storage, and the engine was reset."
          : cause === "folder"
            ? "The engine's version of your files was out of date, so the engine was reset."
            : "The engine crashed and was reset.",
      rest: kept,
    };
  }
  return { head: `The engine was reset: ${reason}.`, rest: kept };
}

// Only a whole-file run is offered again: after a cut selection, running the file would not be what was cut.
export const rerunPath = (kind: ResetKind, run: RunHead | null): string | null =>
  kind !== "user" && run?.kind === "file" && run.path ? run.path : null;

export function runningWhat(run: RunHead): string {
  if (run.kind === "selection" && run.lines) {
    return linesWords(run.lines);
  }
  if (run.kind === "file" && run.path) return baseName(run.path);
  return "a command";
}

export const SLOW_START = {
  head: "The engine is taking longer than usual to start.",
  rest: "You can keep waiting, or reload the page to try again.",
};

export const FAILED_HEAD = "The engine didn't start.";
export const FILES_SAFE = "Your files are safe: you can still edit and download them.";

export function failedActions(reason: FailReason): FailedAction[] {
  switch (reason) {
    case "no-wasm":
      return ["browsers", "download-all"];
    case "download":
    case "memory":
      return ["try-again", "download-all"];
    case "updated":
      return ["reload", "download-all"];
    case "unknown":
      return ["try-again", "reload", "download-all"];
    default:
      return reason satisfies never;
  }
}

export const twiceWords = (reason: FailReason): { head: string; rest: string } => ({
  head: `The engine stopped after failing twice${reason === "memory" ? " (out of memory)" : ""}.`,
  rest: `It won't restart by itself, since each attempt can use a lot of memory. ${FILES_SAFE}`,
});
