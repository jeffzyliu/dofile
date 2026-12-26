import { resetAsks } from "#app/lib/engine/status-words.ts";

import { engine } from "#app/state/engine.ts";
import { openDialog } from "#app/state/notices.ts";
import { engineRuns } from "#app/state/run.ts";

import * as eng from "./engine.ts";

export function askReset() {
  if (resetAsks(engine.value.s, engineRuns.value)) {
    openDialog({ d: "reset" });
  } else {
    eng.reset();
  }
}
