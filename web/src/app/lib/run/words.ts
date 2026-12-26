import type { EngineState, LastRun, Memory, RunHead } from "#app/types.ts";

export const linesWords = ([a, b]: [number, number]) => (a === b ? `line ${a}` : `lines ${a}–${b}`);

export function seconds(s: number): string {
  if (s < 1) return `${s.toFixed(2)} s`;
  if (s < 60) return `${s.toFixed(1)} s`;
  return `${Math.floor(s / 60)} min ${Math.floor(s % 60)} s`;
}

export function ticking(s: number): string {
  if (s < 10) return `${Math.max(0, s).toFixed(1)} s`;
  if (s < 60) return `${Math.floor(s)} s`;
  return `${Math.floor(s / 60)} min ${Math.floor(s % 60)} s`;
}

/** Short, so that the pill keeps its width: PILL_WIDEST sizes it. */
export function pillTime(s: number): string {
  if (s < 10) return `${Math.max(0, s).toFixed(1)} s`;
  if (s < 60) return `${Math.floor(s)} s`;
  return `${Math.min(99, Math.floor(s / 60))} min`;
}
export const PILL_WIDEST = "88 min";

export function runheadWords(run: RunHead, first: boolean, phone: boolean): { head: string; rest: string } {
  if (run.kind === "file") {
    return { head: "Run", rest: `: ${run.path ?? "the file"}, whole file · starts with no locals` };
  }

  const where = run.lines ? linesWords(run.lines) : "the selection";
  const of = phone || !run.path ? "" : ` of ${run.path}`;
  return {
    head: "Run selection",
    rest: `: ${where}${of} · keeps the locals of earlier runs${first ? " (first run: none yet)" : ""}`,
  };
}

export function lastRunWords(r: LastRun): {
  what: string;
  rc: string | null;
  line: number | null;
  where: string | null;
  time: string;
} {
  const what =
    r.rc === 1
      ? "stopped by Break"
      : r.kind === "file"
        ? "whole file (started with no locals)"
        : r.kind === "selection"
          ? r.lines
            ? linesWords(r.lines)
            : "the selection"
          : "a command";

  const rc = r.rc === 0 ? null : `r(${r.rc})`;
  const line = r.rc !== 0 && r.kind !== "command" ? r.line : null;
  const where = line !== null && r.rc !== 1 ? `at line ${line}` : null;
  return { what, rc, line, where, time: seconds(r.seconds) };
}

export const memoryWords = (m: Memory, short = false) =>
  `${short ? "Engine" : "Engine memory"} ${Math.round(m.heap_bytes / 1e6).toLocaleString("en")} MB`;

export const jumpLine = (r: LastRun): number | null =>
  r.rc !== 0 && r.line !== null && r.kind !== "command" && r.path ? r.line : null;

/** null: asking for a run does something in that state (it runs, or opens a prompt). */
export function refusedRunWords(s: EngineState["s"]): string | null {
  switch (s) {
    case "ready":
    case "none":
    case "asking":
    case "declined":
    case "other-tab-idle":
      return null;
    case "running":
    case "breaking":
    case "waiting":
      return "Run is not available until the current run ends";
    case "checking-lock":
    case "checking-cache":
    case "downloading":
    case "starting-list":
    case "starting-worker":
      return "The engine is starting. Try again when it is ready.";
    case "failed":
    case "failed-twice":
    case "other-tab-taking":
      return "Run is not available: the engine isn't running in this tab";
  }
}

export const memoryTitle = "Memory the engine has reserved. A browser gives it back only when the engine restarts.";
