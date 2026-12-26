import type { StatusForm } from "#app/lib/engine/status.ts";
import { statusParts } from "#app/lib/engine/status.ts";

import { secondsSince, secondsToReset } from "#app/state/clock.ts";
import { engine, graphicsPart } from "#app/state/engine.ts";
import { persisted } from "#app/state/files.ts";
import { lastRun, memory } from "#app/state/run.ts";

import { snapshotStart } from "#app/env.ts";

/** The parts of the bar or the strip, from the signals (read here, so the view that calls it follows them). */
export const statusNow = (form: StatusForm) =>
  statusParts(
    {
      st: engine.value,
      lastRun: lastRun.value,
      memory: memory.value,
      graphics: graphicsPart.value,
      persisted: persisted.value,
      snapshotStart,
      secondsSince,
      secondsToReset,
    },
    form,
  );
