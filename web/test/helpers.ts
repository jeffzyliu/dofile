// Apart from harness.ts, which reads the built wheel as soon as it is imported.
import assert from "node:assert/strict";

import type { EngineStateName } from "#app/types.ts";

import type { FileStore } from "#engine/store.ts";

export const text = (bytes: AllowSharedBufferSource) => new TextDecoder().decode(bytes);
export const bytes = (string: string) => new TextEncoder().encode(string);
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const tick = () => sleep(0);

/** A name left out does not compile (the check below). */
export const ENGINE_STATE_NAMES = [
  "checking-lock",
  "checking-cache",
  "none",
  "asking",
  "declined",
  "downloading",
  "starting-list",
  "starting-worker",
  "ready",
  "running",
  "breaking",
  "waiting",
  "failed",
  "failed-twice",
  "other-tab-idle",
  "other-tab-taking",
] as const satisfies readonly EngineStateName[];
export type NamesChecked = [EngineStateName] extends [(typeof ENGINE_STATE_NAMES)[number]] ? true : never;
const _namesChecked: NamesChecked = true;
void _namesChecked;

export async function emptyStore(store: FileStore) {
  for (const f of await store.list()) if (!f.path.includes("/")) await store.remove(f.path);
}

/** `tries` gives a slow machine more time; `ms` does not. */
export type Budget = { tries: number } | { ms: number };

export async function until(ok: () => boolean, what: string | (() => string), budget: Budget, every = 5) {
  const end = "ms" in budget ? performance.now() + budget.ms : Infinity;
  const tries = "tries" in budget ? budget.tries : Infinity;
  for (let i = 0; !ok(); i++) {
    if (i >= tries || performance.now() > end)
      assert.fail(`gave up (${JSON.stringify(budget)}): ${typeof what === "string" ? what : what()}`);
    await sleep(every);
  }
}
