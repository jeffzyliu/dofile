// Everything the page has only for the e2e tests, in one module that main.tsx loads only with ?test in the URL (as it
// loads keyboard-log.ts only with ?kblog): the hook `window.__dofile`, the tab seeds behind it, and the engine's state on <html>.
// Without the flag none of it is loaded, so none of it runs (test/test-hook.test.ts).
import { effect } from "@preact/signals";

import * as Engine from "#app/state/engine.ts";
import * as Files from "#app/state/files.ts";

import { selection } from "#app/controllers/documents.ts";
import { breakRun, drops, reset, start } from "#app/controllers/engine.ts";
import { focusWanted } from "#app/controllers/file-tree.ts";
import { runCode } from "#app/controllers/run.ts";
import { store } from "#app/controllers/store.ts";
import type { EngineClient } from "#engine/client.ts";

import { hookState } from "./hook-state.ts";
import { documentSeeds } from "./seeds.ts";

/** Set `window.__dofile` and keep `<html data-engine>` at the engine's state name (no CSS reads it). With ?test=manual the
 *  page starts no engine until the test calls start(). The store is blocked until the engine lock answers: wait for
 *  `!store.blocked` before writing. */
export function installTestHook(client: EngineClient) {
  const hook = {
    engine: client,
    store,
    start,
    persisted: () => Files.persisted.value,
    engineBytes: Engine.engineBytes,
    state: hookState(),
    documents: documentSeeds,
    run: (code: string) => runCode(code, { kind: "file", path: "test.do", fresh_locals: true }),
    breakRun,
    reset,
    selection,
    drops,
    focusWanted,
  };

  effect(() => {
    document.documentElement.dataset.engine = Engine.engine.value.s;
  });

  Object.assign(window, { __dofile: hook });
  return hook;
}

/** The type of `window.__dofile`, for e2e/hook.ts. */
export type DofileHook = ReturnType<typeof installTestHook>;
