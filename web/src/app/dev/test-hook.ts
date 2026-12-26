// Loaded only with ?test in the URL, so none of it runs for a visitor.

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

export type DofileHook = ReturnType<typeof installTestHook>;
