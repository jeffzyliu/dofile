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

type Current = {
  runId: number;
  theme: "light" | "dark";
  t0: number;
  streamed: string;
  promise: Promise<RunResult>;
  done: (result: RunResult) => void;
};

const progress: { lastRunId: number; current: Current | null } = { lastRunId: 0, current: null };

function began(head: RunHead, theme: "light" | "dark", code: string) {
  const runId = ++progress.lastRunId;

  if (head.kind !== "command" && layout.value === "phone") showPhone("log");

  const add: LogItem[] = head.kind === "command" ? [] : [{ t: "runhead", run: head, first: W.engineRuns.value === 0 }];

  // counted now, not at the end: a reset that cuts this run sets the count back to 0
  W.engineRuns.value++;

  const unsaved = tabs.value.filter((t) => t.dirty).map((t) => t.path);
  const sent = head.kind === "command" ? {} : { code };
  W.log.value = [...W.log.value, ...add, { t: "text", text: "", runId, streaming: true, unsaved, ...sent }];
  say("Run started");

  let done!: (result: RunResult) => void;
  const promise = new Promise<RunResult>((resolve) => {
    done = resolve;
  });

  W.runningHead.value = head;
  progress.current = { runId, theme, t0: performance.now(), streamed: "", promise, done };
}

function streamed(chunk: string) {
  const { current } = progress;
  if (!current) return;
  current.streamed += chunk;
  setText(current.runId, current.streamed);
}

function ended(r: RunResult) {
  const run = progress.current;
  const head = W.runningHead.value;
  if (!run || !head) return;
  progress.current = null;
  W.runningHead.value = null;

  const { runId } = run;
  const seconds = (performance.now() - run.t0) / 1000;
  const own = engine.isMachineResult(r);

  const reset = own && r.kind !== "run-failed";

  const offset = head.kind === "selection" && head.lines ? head.lines[0] - 1 : 0;
  const line = r.error_line == null ? null : r.error_line + offset;
  const end: LastRun = { ...head, rc: r.rc, line, seconds };
  if (r.skipped?.length) end.skipped = r.skipped;
  if (r.store_error) end.store_error = r.store_error;

  // the stream can stop short of the full log
  setText(runId, own ? run.streamed : r.log, end);
  if (own && r.error) W.log.value = [...W.log.value, { t: "note", text: r.error }];
  addGraphs(r, runId, run.theme);

  // another tab took over: engineGone has cleared lastRun, and a new engine may already be on its way here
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

  void Promise.allSettled([afterRun(r.files), reset ? null : refreshData()]).then((after) => {
    for (const a of after)
      if (a.status === "rejected") console.warn(`[dofile] after the run: ${a.reason?.message ?? a.reason}`);
    run.done(r);
  });
}

function engineReady() {
  engine.call("memory").then(
    (m) => {
      W.memory.value = m;
    },
    (e) => unlessGone(e),
  );
}

function unlessGone(e: ClientError | undefined) {
  if (e?.kind !== "no-engine" && e?.kind !== "reset") {
    console.warn(`[dofile] a read of the engine failed: ${e?.message ?? e}`);
  }
}

function engineGone() {
  W.engineRuns.value = 0;
  W.results.value = W.macros.value = null;
  W.data.value = W.rows.value = null;
  W.memory.value = null;
  W.lastRun.value = null;
}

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

function remember(command: string) {
  if (W.history.value.at(-1) !== command) W.history.value = [...W.history.value, command];
}

type Refused = { how: "refused"; done: Promise<null> };
type Requested = { how: "started"; done: Promise<RunResult> } | Refused;
type RequestedCommand = Requested | { how: "cleared"; done: Promise<null> };

export const handlers: engine.RunHandlers = { began, log: streamed, ended, engineReady, engineGone };

export function requestRun(code: string, head: RunHead): Requested {
  if (!engine.run(code, head)) return { how: "refused", done: Promise.resolve(null) };
  const { current } = progress;
  if (!current) {
    throw new Error(
      "a run started and run.ts's began() was not called: the engine controller is not connected to run.ts's handlers (connectRun(handlers))",
    );
  }
  return { how: "started", done: current.promise };
}

export async function runCode(code: string, head: RunHead): Promise<RunResult | null> {
  return requestRun(code, head).done;
}

export const isClearCommand = (text: string): boolean => text.trim() === "cls";

export function runCommand(text: string): RequestedCommand {
  const command = text.trim();
  if (!command) return { how: "refused", done: Promise.resolve(null) };

  if (isClearCommand(command)) {
    clearLog();
    remember(command);
    say("Log cleared");
    return { how: "cleared", done: Promise.resolve(null) };
  }

  const requested = requestRun(command, { kind: "command", fresh_locals: false });
  if (requested.how === "started") remember(command);
  return requested;
}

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
    unlessGone(e);
  }
}

export async function moreRows(count = BROWSE_ROWS): Promise<boolean> {
  const from = W.rows.value;
  if (!from || "error" in from || from.more <= 0) return false;

  let next: BrowseRows;
  try {
    next = await engine.call("browse", { offset: from.offset + from.rows.length, limit: count });
  } catch (e: any) {
    unlessGone(e);
    return false;
  }

  if (W.rows.value !== from || "error" in next || !next.rows.length) return false;

  // a run may have changed the data, with its refreshData() still to answer
  if (next.offset !== from.offset + from.rows.length || next.vars.join(" ") !== from.vars.join(" ")) return false;
  W.rows.value = { ...from, rows: [...from.rows, ...next.rows], more: next.more };
  return true;
}

export function canClearLog(): boolean {
  return W.graphs.value.length > 0 || W.log.value.some((i) => !(i.t === "head" || (i.t === "text" && i.streaming)));
}

/** A run in progress keeps its text item, so that the rest of its log still arrives. */
export function clearLog() {
  W.log.value = W.log.value.filter((i) => i.t === "head" || (i.t === "text" && i.streaming));
  clearGraphs();
}
