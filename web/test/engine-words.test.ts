// The log's notes are chosen by the engine's own words: a new engine that says them another way must fail here.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import "fake-indexeddb/auto";

import { IDBFactory } from "fake-indexeddb";

import { classify, runError } from "#app/lib/log/classify.ts";

import { EngineClient } from "#engine/client.ts";
import { openStore } from "#engine/store.ts";

import { noteFor } from "#app/views/log/notes.ts";

import { endWorkers, extraWheels, nodeWorker, runOn, startWorker, wheel } from "./harness.ts";

after(endWorkers);

test("the page's engine still says what the log's notes look for", { timeout: 240_000 }, async () => {
  const store = openStore({ indexedDB: new IDBFactory() });
  const eng = new EngineClient({ createWorker: () => nodeWorker({ store }), wheel, extraWheels, store });
  await startWorker(eng);

  const noteAfter = async (code: string) => {
    const r = await runOn(eng, code);
    return noteFor(r.rc, runError(classify(r.log)));
  };
  assert.match((await noteAfter("restore")) ?? "", /^Nothing was preserved/);
  assert.match((await noteAfter("reghdfe y x")) ?? "", /^reghdfe is a community command/);
  assert.equal(await noteAfter("frobnicate y x"), null);

  eng.worker!.terminate();
});
