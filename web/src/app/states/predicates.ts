// Which engine states mean what, for the views. A view asks one of these, never a set of state names. Each of the first
// seven is the group of the same name in GROUPS (engine/machine.ts), which says what it means, and narrows the state.

import type { EngineState } from "../types.ts";

import { accepts, isIn } from "../../engine/machine.ts";

export const engineUp = (st: EngineState) => isIn("engineUp", st);
export const runOn = (st: EngineState) => isIn("runOn", st);
export const breakAsked = (st: EngineState) => isIn("breakAsked", st);
export const engineStarting = (st: EngineState) => isIn("engineStarting", st);
export const engineLoading = (st: EngineState) => isIn("engineLoading", st);
export const workerReachable = (st: EngineState) => isIn("workerReachable", st);
export const otherTab = (st: EngineState) => isIn("otherTab", st);

/** The engine takes a reset now (the machine's table has a `reset` cell in this state). */
export const takesReset = (st: EngineState): boolean => accepts(st.s, "reset");
/** The engine takes a run now (the machine's table has a `run` cell in this state). */
export const takesRun = (st: EngineState): boolean => accepts(st.s, "run");
