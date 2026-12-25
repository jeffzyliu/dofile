// The engine's state: what the page knows of the engine and of its graphics part. The writer is app/controllers/engine.ts, through
// `engineWriter`; everything else reads.

import type { ReadonlySignal } from "@preact/signals-core";
import { signal } from "@preact/signals-core";

import type { EngineState } from "#app/types.ts";
import type { GraphicsProgress } from "#engine/types.ts";

// The download size for the prompt, in bytes as a host sends them. The build writes it into the page
// (<meta name="dofile-engine-bytes">, vite.config.ts), so it is there before any download. null: not a built page.
function metaEngineBytes(doc: Document | undefined = globalThis.document): number | null {
  const bytes = Number(doc?.querySelector('meta[name="dofile-engine-bytes"]')?.getAttribute("content"));
  return bytes > 0 ? bytes : null;
}

export const engineWriter = {
  engine: signal<EngineState>({ s: "checking-lock" }),
  // not an engine state, so it does not go through the machine: the transport's onGraphics writes it
  graphicsPart: signal<GraphicsProgress | null>(null),
};
export const engine: ReadonlySignal<EngineState> = engineWriter.engine;
export const isolated: ReadonlySignal<boolean> = signal(Boolean(globalThis.crossOriginIsolated)); // set once at load
/** Progress of a lazy snapshot's graphics part; null with none. */
export const graphicsPart: ReadonlySignal<GraphicsProgress | null> = engineWriter.graphicsPart;
export const engineBytes = metaEngineBytes();
