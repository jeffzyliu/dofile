// The run controller: what a run leaves in the state (docs/design/SPEC.md, sections 3.5 and 4). It does not read the
// engine's state: a run goes to engine.run(), which answers at once whether it started or was refused (nothing is kept
// to run later). What happens to a run and to the engine reaches this file through `handlers`.
//
// The log streams: chunks grow one text item. When the result comes, its `log` replaces that item's text, never adds to
// it: the stream can stop short of the log with no marker (the log cap, the sandbox notes added after the run). A
// result the machine made itself (rc 9998: a reset, or a run whose op failed in the worker) has no log of its own, so
// what streamed in stays, with the reason as a note.

import type { Graph, LastRun, LogItem, RunHead } from "#app/types.ts";
import type { BrowseRows, ClientError, RunResult } from "#engine/types.ts";
import { BROWSE_ROWS } from "#engine/types.ts";

import { layout, showPhone } from "#app/state/layout.ts";
import { say } from "#app/state/notices.ts";
import { runWriter as W } from "#app/state/run.ts";

import { tabs } from "./documents.ts";
import * as engine from "./engine.ts";
import { afterRun } from "./files.ts";
import { clearGraphs, keepGraphs, nextGraphNumber } from "./graphs.ts";

/** The run in progress: its number, how it was started, what streamed in, and its promise. */
type Current = {
  runId: number;
  head: RunHead;
  theme: "light" | "dark";
  t0: number;
  streamed: string;
  promise: Promise<RunResult>;
  done: (result: RunResult) => void;
};

const progress: { lastRunId: number; current: Current | null } = { lastRunId: 0, current: null };

/** A run started: its items go into the log. `theme` is what the run is sent as plot_theme. */
function began(head: RunHead, theme: "light" | "dark") {
  const runId = ++progress.lastRunId; // the run's items carry it
  if (head.kind !== "command" && layout.value === "phone") showPhone("log"); // Run opens the Log tab
  const add: LogItem[] = head.kind === "command" ? [] : [{ t: "runhead", run: head, first: W.engineRuns.value === 0 }];
  // now, not after the run: a reset that cuts it starts the count again, and the next run is first
  W.engineRuns.value++;
  const unsaved = tabs.value.filter((t) => t.dirty).map((t) => t.path); // for the note under a nested do
  W.log.value = [...W.log.value, ...add, { t: "text", text: "", runId, streaming: true, unsaved }];
  say("Run started");
  let done!: (result: RunResult) => void;
  const promise = new Promise<RunResult>((resolve) => {
    done = resolve;
  });
  progress.current = { runId, head, theme, t0: performance.now(), streamed: "", promise, done };
}

/** A chunk of the running run's log. */
function streamed(chunk: string) {
  const { current } = progress;
  if (!current) return;
  current.streamed += chunk;
  setText(current.runId, current.streamed);
}

/** The run ended, with the engine's result, or with the machine's own (rc 9998) when it was cut. When a reset or
 *  another tab cut it, engineGone came first, in the same step. */
function ended(r: RunResult) {
  const run = progress.current;
  if (!run) return;
  progress.current = null;
  const { runId } = run;
  const seconds = (performance.now() - run.t0) / 1000;
  const own = engine.isMachineResult(r); // no log of its own
  const reset = own && r.kind !== "run-failed"; // the engine is gone (or another tab has it); run-failed keeps it

  // a rename during the run moved the log's run head (state/run.ts runMoved), not `run.head`
  const at = W.log.value.findIndex((i) => i.t === "text" && i.runId === runId);
  const shown = W.log.value[at - 1];
  const head = shown?.t === "runhead" ? shown.run : run.head;
  const offset = head.kind === "selection" && head.lines ? head.lines[0] - 1 : 0;
  const line = r.error_line == null ? null : r.error_line + offset;
  const end: LastRun = { ...head, rc: r.rc, line, seconds };
  if (r.skipped?.length) end.skipped = r.skipped;
  if (r.store_error) end.store_error = r.store_error;
  setText(runId, own ? run.streamed : r.log, end);
  if (own && r.error) W.log.value = [...W.log.value, { t: "note", text: r.error }];
  addGraphs(r, runId, run.theme);
  // a run cut because another tab took the lock (kind "stopped") is not this tab's last run: engine-gone cleared
  // lastRun, and a quick take-over may already have started a new engine
  if (!(own && r.kind === "stopped")) W.lastRun.value = end;
  if (r.results) W.results.value = r.results;
  say(
    r.rc === 0
      ? "Run finished"
      : r.rc === 1
        ? "Run stopped by Break"
        : reset
          ? r.kind === "stopped"
            ? "Run ended: another tab took over"
            : "Run ended: the engine was reset"
          : own
            ? "Run failed: the engine could not finish it"
            : `Run finished: error r(${r.rc})${line ? ` at line ${line}` : ""}`,
  );
  // the run's promise settles once the after-run work is over, even when some of it failed (its cause to the console)
  void Promise.allSettled([afterRun(r.files), reset ? null : refreshData()]).then((after) => {
    for (const a of after)
      if (a.status === "rejected") console.warn(`[dofile] after the run: ${a.reason?.message ?? a.reason}`);
    run.done(r);
  });
}

/** An engine is ready: read its memory. */
function engineReady() {
  engine.call("memory").then(
    (m) => {
      W.memory.value = m;
    },
    (e) => unlessGone(e),
  );
}

/** A read that failed. The engine being gone (no engine, or a reset meanwhile) is no news: engineGone clears what it
 *  held. Any other failure is a bug or a broken worker: it goes to the console. */
function unlessGone(e: ClientError | undefined) {
  if (e?.kind !== "no-engine" && e?.kind !== "reset")
    console.warn(`[dofile] a read of the engine failed: ${e?.message ?? e}`);
}

/** The engine is gone (a reset, or another tab has it): nothing of it is in memory. */
function engineGone() {
  W.engineRuns.value = 0;
  W.results.value = W.macros.value = null;
  W.data.value = W.rows.value = null;
  W.memory.value = null;
  W.lastRun.value = null;
}

/** The text item of the run `runId`: still streaming, or (with `end`) the run has ended. */
function setText(runId: number, text: string, end: LastRun | undefined = undefined) {
  W.log.value = W.log.value.map((i) =>
    i.t === "text" && i.runId === runId ? { ...i, text, streaming: !end, ...(end ? { end } : {}) } : i,
  );
}

function addGraphs(r: RunResult, runId: number, theme: "light" | "dark") {
  if (!r.images.length) return;
  const added: Graph[] = r.images.map((png, i) => ({
    n: nextGraphNumber(),
    png,
    theme,
    from: "run",
    runId,
    command: r.graph_commands[i],
    line: r.graph_lines[i] ?? null,
  }));
  W.log.value = [...W.log.value, ...added.map((g): LogItem => ({ t: "graph", n: g.n }))];
  keepGraphs(added);
}

/** What asking for a run gave, known at once. "started": `done` settles with its result, after the after-run reads.
 *  "refused": the engine was not ready; nothing happens, now or later, and `done` is null at once. */
type Requested = { how: "started"; done: Promise<RunResult> } | { how: "refused"; done: Promise<null> };

/** What the engine controller calls (connectRun). */
export const handlers: engine.RunHandlers = { began, log: streamed, ended, engineReady, engineGone };

/** Ask the engine controller for a run. */
export function requestRun(code: string, head: RunHead): Requested {
  if (!engine.run(code, head)) return { how: "refused", done: Promise.resolve(null) };
  // began() ran in the step that run() made, so the run is `current`, unless connectRun got other handlers
  const { current } = progress;
  if (!current)
    throw new Error(
      "a run started and run.ts's began() was not called: the engine controller is not connected to run.ts's handlers (connectRun(handlers))",
    );
  return { how: "started", done: current.promise };
}

/** Run `code` as `head` says (SPEC section 4). Resolves with the result, or null when it did not run. */
export async function runCode(code: string, head: RunHead): Promise<RunResult | null> {
  return requestRun(code, head).done;
}

/** One command, as the command line, Load and Import send it: kind "command", the locals kept. A command that runs is
 *  added to `history` (not twice in a row), also when it ends in an error; one that is refused is not, and an empty
 *  command is refused. */
export function runCommand(text: string): Requested {
  const command = text.trim();
  if (!command) return { how: "refused", done: Promise.resolve(null) };
  const requested = requestRun(command, { kind: "command", fresh_locals: false });
  if (requested.how === "started" && W.history.value.at(-1) !== command)
    W.history.value = [...W.history.value, command];
  return requested;
}

/** Read the data, its first rows, the macros and the memory. With no engine, or when it is reset meanwhile, nothing is
 *  written: the calls reject, and engineGone clears these. */
export async function refreshData() {
  try {
    const [data, rows, macros, memory] = await Promise.all([
      engine.call("describe"),
      engine.call("browse", { limit: BROWSE_ROWS }),
      engine.call("macros"),
      engine.call("memory"),
    ]);
    W.data.value = data;
    W.rows.value = rows;
    W.macros.value = macros;
    W.memory.value = memory;
  } catch (e: any) {
    unlessGone(e); // no engine, or it was reset meanwhile
  }
}

/** "Show 50 more": append the next rows of the data to `rows`, unless a run or a new engine replaced `rows` meanwhile.
 *  @returns true when rows were added. */
export async function moreRows(count = BROWSE_ROWS): Promise<boolean> {
  const from = W.rows.value;
  if (!from || "error" in from || from.more <= 0) return false;
  let next: BrowseRows;
  try {
    next = await engine.call("browse", { offset: from.offset + from.rows.length, limit: count });
  } catch (e: any) {
    unlessGone(e); // no engine, or it was reset meanwhile
    return false;
  }
  if (W.rows.value !== from || "error" in next || !next.rows.length) return false;
  // rows of other data (a run ended, and its refreshData() has not answered yet) do not continue these
  if (next.offset !== from.offset + from.rows.length || next.vars.join(" ") !== from.vars.join(" ")) return false;
  W.rows.value = { ...from, rows: [...from.rows, ...next.rows], more: next.more };
  return true;
}

/** Whether "Clear log" has anything to remove: a log item other than the head and the streaming run's text item (which
 *  clearLog keeps), or a graph. Reads signals: call it while drawing. */
export function canClearLog(): boolean {
  return W.graphs.value.length > 0 || W.log.value.some((i) => !(i.t === "head" || (i.t === "text" && i.streaming)));
}

/** Clear the log and the graphs, not the data. The head stays, as a fresh page shows it. A run in progress keeps its
 *  text item, so its log still arrives. */
export function clearLog() {
  W.log.value = W.log.value.filter((i) => i.t === "head" || (i.t === "text" && i.streaming));
  clearGraphs();
}
