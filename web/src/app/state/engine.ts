import type { ReadonlySignal } from "@preact/signals-core";
import { signal } from "@preact/signals-core";

import type { EngineState } from "#app/types.ts";
import type { GraphicsProgress } from "#engine/types.ts";

// The build writes the download size into the page, so it is known before any download. null: not a built page.
function metaEngineBytes(doc: Document | undefined = globalThis.document): number | null {
  const bytes = Number(doc?.querySelector('meta[name="dofile-engine-bytes"]')?.getAttribute("content"));
  return bytes > 0 ? bytes : null;
}

export const engineWriter = {
  engine: signal<EngineState>({ s: "checking-lock" }),
  // not an engine state, so it does not go through the machine
  graphicsPart: signal<GraphicsProgress | null>(null),
};
export const engine: ReadonlySignal<EngineState> = engineWriter.engine;
export const isolated: ReadonlySignal<boolean> = signal(Boolean(globalThis.crossOriginIsolated));
export const graphicsPart: ReadonlySignal<GraphicsProgress | null> = engineWriter.graphicsPart;
export const engineBytes = metaEngineBytes();
