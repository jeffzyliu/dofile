import type { EngineState } from "#app/types.ts";

import { accepts, isIn } from "#engine/machine.ts";

export const engineUp = (st: EngineState) => isIn("engineUp", st);
export const runOn = (st: EngineState) => isIn("runOn", st);
export const breakAsked = (st: EngineState) => isIn("breakAsked", st);
export const engineStarting = (st: EngineState) => isIn("engineStarting", st);
export const engineLoading = (st: EngineState) => isIn("engineLoading", st);
export const workerReachable = (st: EngineState) => isIn("workerReachable", st);
export const otherTab = (st: EngineState) => isIn("otherTab", st);

/** The download prompt is open or can be asked for. */
export const beforeDownload = (st: EngineState): boolean => accepts(st.s, "ask") && !otherTab(st);
export const takesReset = (st: EngineState): boolean => accepts(st.s, "reset");
export const takesRun = (st: EngineState): boolean => accepts(st.s, "run");
