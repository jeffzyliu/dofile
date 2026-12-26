// The Run and Break buttons in each state of the engine. The views draw them.

import type { EngineState } from "#app/types.ts";

import { startOffer } from "./start.ts";

const RUN = { label: "Run", disabled: false, busy: false, start: false } as const;
const RUN_OFF = { ...RUN, disabled: true } as const;
const START = { ...RUN, label: "Start engine", start: true } as const;

// The icons say Run and Break, so the labels are short; a view gives a screen reader the long name.
export const RUN_LABELS = ["Run", "Start engine", "Starting…", "Not started"] as const;
export const BREAK_LABELS = ["Break", "Break (reset)", "Stopping…", "Reset now"] as const;

export type RunButton = {
  label: (typeof RUN_LABELS)[number];
  disabled: boolean;
  busy: boolean; // a run is on: a press says nothing
  start: boolean; // a press starts the engine
  reason?: string;
};
export type BreakButton = { label: (typeof BREAK_LABELS)[number]; live: boolean; disabled: boolean };

/** `refusal`: why the open file cannot run, or null. */
export function runButton(st: EngineState, refusal: string | null): RunButton {
  switch (st.s) {
    case "none":
    case "asking":
    case "declined":
    case "other-tab-idle":
      return START;
    case "failed":
    case "failed-twice":
      return startOffer(st) === "off" ? { ...RUN_OFF, label: "Not started" } : START;
    case "other-tab-taking":
      return { ...START, disabled: true }; // the label it had, for the moment a take-over lasts
    case "ready":
      return refusal === null ? RUN : { ...RUN_OFF, reason: refusal };
    case "running":
      return { ...RUN, busy: true };
    case "breaking":
    case "waiting":
      return { ...RUN_OFF, busy: true };
    case "downloading":
    case "starting-list":
    case "starting-worker":
      return { ...RUN_OFF, label: "Starting…" };
    case "checking-lock":
    case "checking-cache":
      return RUN_OFF;
    default:
      return st satisfies never;
  }
}

/** `isolated`: whether the page can interrupt a run; without it Break resets the engine. */
export function breakButton(st: EngineState, isolated: boolean): BreakButton {
  switch (st.s) {
    case "running":
      return { label: isolated ? "Break" : "Break (reset)", live: true, disabled: false };
    case "breaking":
      return { label: "Stopping…", live: false, disabled: true };
    case "waiting":
      return { label: "Reset now", live: true, disabled: false };
    case "none":
    case "checking-lock":
    case "checking-cache":
    case "asking":
    case "declined":
    case "downloading":
    case "starting-list":
    case "starting-worker":
    case "ready":
    case "failed":
    case "failed-twice":
    case "other-tab-idle":
    case "other-tab-taking":
      return { label: "Break", live: false, disabled: true };
    default:
      return st satisfies never;
  }
}
