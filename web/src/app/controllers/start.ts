import type { EngineState } from "#app/types.ts";

import { takesRun } from "#app/lib/engine/predicates.ts";
import { failedActions } from "#app/lib/engine/status-words.ts";

import { engine as engineState } from "#app/state/engine.ts";

import * as engine from "./engine.ts";

/** What "Start engine" does while there is no engine. "off": nothing can start it from here. */
type StartOffer = "prompt" | "retry" | "take-over" | "off";

/** Null when there is an engine, or one on its way. */
export function startOffer(st: EngineState): StartOffer | null {
  switch (st.s) {
    case "none":
    case "asking":
    case "declined":
      return "prompt";
    case "failed":
      return failedActions(st.reason).includes("try-again") ? "retry" : "off";
    case "failed-twice":
    case "other-tab-taking":
      return "off";
    case "other-tab-idle":
      return "take-over";
    case "checking-lock":
    case "checking-cache":
    case "downloading":
    case "starting-list":
    case "starting-worker":
    case "ready":
    case "running":
    case "breaking":
    case "waiting":
      return null;
    default:
      return st satisfies never;
  }
}

export const noEngine = (): boolean => startOffer(engineState.value) !== null;

export function startEngine(): StartOffer | null {
  const offer = startOffer(engineState.value);
  if (offer === "prompt" || offer === "take-over") engine.ask();
  else if (offer === "retry") engine.start();
  return offer;
}

export const startFirst = (offer: StartOffer, what: string): string =>
  offer === "off" ? `The engine isn't running: can't ${what}` : `Start the engine to ${what}`;
/** `off` looks disabled but takes the focus and a press, which says why in a toast. */
export const barButton = (offer: StartOffer | null, command: string | null, takesRun: boolean) => ({
  off: offer !== null,
  disabled: command === null || (offer === null && !takesRun),
});
export const barOf = (st: EngineState, command: string | null) => {
  const offer = startOffer(st);
  return { offer, ...barButton(offer, command, takesRun(st)) };
};
export const startHint = (offer: StartOffer): string =>
  offer === "off" ? "The engine isn't running" : "Start the engine to run code";
