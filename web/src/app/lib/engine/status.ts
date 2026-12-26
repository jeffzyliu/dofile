// What the status bar (`full`) and the phone's strip (`short`) say, as parts in the order they are drawn.

import type { EngineState, LastRun, Memory } from "#app/types.ts";
import type { GraphicsProgress } from "#engine/types.ts";

import { megabytes } from "#app/lib/files/bytes.ts";
import { jumpLine, lastRunWords, linesWords, memoryTitle, memoryWords, ticking } from "#app/lib/run/words.ts";

import { breakAsked, engineLoading, engineUp } from "./predicates.ts";
import { stageStatus, stagesOf } from "./status-words.ts";

const linesNote = (l?: [number, number]) => (l ? ` ${linesWords(l)}` : "");

function stateWords(i: StatusInput, form: StatusForm): { head: string | null; rest: string | null } {
  const st = i.st;
  switch (st.s) {
    case "checking-lock":
    case "checking-cache":
      return { head: "Loading", rest: null };
    case "none":
    case "asking":
      return { head: null, rest: "No engine yet" };
    case "declined":
      return { head: "No engine", rest: " · Start engine downloads it" };
    case "downloading":
      return { head: "Starting", rest: " · downloading" };
    case "starting-list":
    case "starting-worker": {
      const all = stagesOf(i.snapshotStart);
      return {
        head: "Starting",
        rest: ` · ${stageStatus[st.stage]} (step ${all.indexOf(st.stage) + 1} of ${all.length}) · ${ticking(i.secondsSince(st.t0))}`,
      };
    }
    case "ready":
      return { head: "Ready", rest: null };
    case "running":
      return {
        head: "Running",
        rest:
          form === "full" ? `${linesNote(st.run.lines)} · ${ticking(i.secondsSince(st.t0))}` : linesNote(st.run.lines),
      };
    case "breaking":
      return { head: "Stopping", rest: ` · resets in ${i.secondsToReset(st)} s` };
    case "waiting":
      return { head: "Waiting", rest: " · Break after this command" };
    case "failed":
      return { head: "Not started", rest: " · the engine didn't start" };
    case "failed-twice":
      return { head: "Stopped", rest: " · failed twice" };
    case "other-tab-idle":
    case "other-tab-taking":
      return { head: "Paused", rest: " · another tab has the engine" };
  }
}

function lastRunFull(r: LastRun): StatusPart {
  const w = lastRunWords(r);
  const lead = `Last run: ${w.what} · `;
  if (!w.rc) return { t: "lastRun", lead, rc: null, tail: w.time };
  return { t: "lastRun", lead, rc: w.rc, tail: `${w.where ? ` ${w.where} · ` : " · "}${w.time}` };
}

function lastRunShort(r: LastRun): StatusPart {
  const w = lastRunWords(r);
  if (w.line !== null) {
    return { t: "lastRun", lead: "", rc: w.rc, tail: `${r.rc === 1 ? "before line" : "line"} ${w.line} · ${w.time}` };
  }
  return { t: "lastRun", lead: w.rc === null ? "Last run: " : "", rc: w.rc, tail: w.time };
}

function graphsPart(i: StatusInput): StatusPart | null {
  const g = i.graphics;
  // a failed fetch shows nothing here: the graph that needs it says why
  if (g?.state !== "fetching" || !engineUp(i.st)) return null;
  const mb = (n: number) => megabytes(n, 1);
  const of = `${mb(g.received)} of ${mb(g.total)} MB`;
  return {
    t: "graphs",
    percent: g.total ? Math.min(100, (100 * g.received) / g.total) : 0,
    label: `Graphs loading, ${of}`,
    title: of,
  };
}

// LICENSE-POLICY.md's sentence
const AFFILIATION = "Stata is a registered trademark of StataCorp LLC; dofile is not affiliated with StataCorp.";

export type StatusForm = "full" | "short";

export type StatusPart =
  | { t: "state"; state: EngineState["s"]; busy: boolean; bold: string | null; rest: string | null }
  | { t: "timer"; text: string }
  | { t: "lastRun"; lead: string; rc: string | null; tail: string }
  | { t: "graphs"; percent: number; label: string; title: string }
  | { t: "memory"; text: string; title: string }
  | { t: "spacer" }
  | { t: "jump"; line: number; path: string | undefined }
  | { t: "affiliation"; short: string; full: string }
  | { t: "note"; text: string };

export interface StatusInput {
  st: EngineState;
  lastRun: LastRun | null;
  memory: Memory | null;
  graphics: GraphicsProgress | null;
  persisted: boolean | null; // null: not known yet
  snapshotStart: boolean;
  secondsSince: (t0: number) => number;
  secondsToReset: (st: EngineState & { s: "breaking" }) => number;
}

export function statusParts(i: StatusInput, form: StatusForm): StatusPart[] {
  const { st, memory: mem } = i;
  const full = form === "full";
  const { head, rest } = stateWords(i, form);
  const timer = breakAsked(st) ? ticking(i.secondsSince(st.t0)) : null;
  const run = st.s === "ready" ? i.lastRun : null;
  const graphs = graphsPart(i);
  const memory: StatusPart | null = mem ? { t: "memory", text: memoryWords(mem, !full), title: memoryTitle } : null;
  const parts: (StatusPart | null)[] = [];

  if (full) {
    parts.push({ t: "state", state: st.s, busy: st.s !== "ready", bold: head, rest });
    if (timer) parts.push({ t: "timer", text: timer });
    if (run) parts.push(lastRunFull(run));

    parts.push(
      graphs,
      memory,
      { t: "spacer" },
      { t: "affiliation", short: "Not affiliated with StataCorp", full: AFFILIATION },
    );

    if (engineLoading(st)) {
      parts.push({ t: "note", text: "You can edit and upload while it starts" });
    } else if (i.persisted !== null) {
      parts.push({
        t: "note",
        text: i.persisted ? "Files are kept in this browser" : "Files may be cleared by this browser",
      });
    }

    return parts.filter((p) => p !== null);
  }

  if (run) {
    const jump = jumpLine(run);
    parts.push(
      lastRunShort(run),
      memory,
      { t: "spacer" },
      jump === null ? null : { t: "jump", line: jump, path: run.path },
    );
  } else {
    parts.push(
      { t: "state", state: st.s, busy: st.s !== "ready", bold: head, rest: timer ? `${rest ?? ""} · ${timer}` : rest },
      memory,
    );
  }

  parts.push(graphs);
  return parts.filter((p) => p !== null);
}
