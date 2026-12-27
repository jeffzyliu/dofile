import { effect } from "@preact/signals-core";

import type { RunResult } from "#engine/types.ts";

import { breakAsked, takesRun } from "#app/lib/engine/predicates.ts";

import { engine } from "#app/state/engine.ts";
import { lastRun } from "#app/state/run.ts";

import { runCommand } from "#app/controllers/run.ts";
import { noEngine } from "#app/controllers/start.ts";

import type { InTurn, RunOne } from "./paste.ts";
import { inTurnWords, pastedLines } from "./paste.ts";

/**
 * The command's rc, "taken" when another tab took the engine, or "break" when Break was pressed and the command ended
 * well before it could stop. The rc comes from lastRun, written in the step that
 * ends the run; `done` settles only after the page's after-run reads. So the next pasted line starts in a microtask,
 * before any other input can put a run between two lines.
 */
async function whenEnds(before: unknown, done: Promise<RunResult>): Promise<number | "taken" | "break"> {
  return new Promise((resolve) => {
    let stop = () => {};
    let over = false;
    let wasBreakAsked = false;

    const end = (rc: number | "taken") => {
      if (over) return;
      over = true;
      queueMicrotask(() => {
        stop();
        resolve(rc === 0 && wasBreakAsked ? "break" : rc);
      });
    };

    stop = effect(() => {
      if (breakAsked(engine.value)) wasBreakAsked = true;
      const r = lastRun.value;
      if (r && r !== before) end(r.rc);
    });

    void done.then((r) => end(r.kind === "stopped" ? "taken" : r.rc));
  });
}

type Paste = { do: "ordinary" } | { do: "refused"; words: string } | { do: "run"; lines: string[] };

/**
 * Decided before anything changes. When the engine is not ready the lines are refused whole: refused at the first, the
 * others and the text after the cursor would be lost.
 */
export function pastePlan(before: string, pasted: string, after: string): Paste {
  if (noEngine()) return { do: "ordinary" };
  const lines = pastedLines(before, pasted, after);
  if (!lines) return { do: "ordinary" };
  if (takesRun(engine.value)) return { do: "run", lines };
  const refused: InTurn = { total: lines.length, ran: 0, stop: { line: 1, why: "refused" } };
  return { do: "refused", words: inTurnWords(refused) ?? "The engine can't take a command now" };
}

export const putBack = (lines: readonly string[], r: InTurn, fieldText: string): string | null =>
  r.stop?.why === "refused" && !fieldText && !noEngine() ? lines[r.stop.line - 1] : null;

export const runOne: RunOne = (line) => {
  const before = lastRun.value;
  const requested = runCommand(line);
  if (requested.how === "cleared") return { how: "started", done: Promise.resolve(0) };
  return requested.how === "started" ? { how: "started", done: whenEnds(before, requested.done) } : { how: "refused" };
};
