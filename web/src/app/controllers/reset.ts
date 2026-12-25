import { resetAsks } from "#app/lib/engine/status-words.ts";

import { engine } from "#app/state/engine.ts";
import { openDialog } from "#app/state/notices.ts";
import { engineRuns } from "#app/state/run.ts";

import * as eng from "./engine.ts";

/** Reset at once only when the engine is ready and nothing has run on it since it started; otherwise ask first
 *  (lib/engine/status-words.ts resetAsks). */
export function askReset() {
  if (resetAsks(engine.value.s, engineRuns.value)) openDialog({ d: "reset" });
  else eng.reset();
}
