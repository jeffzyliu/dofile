import assert from "node:assert/strict";
import { test } from "node:test";

import type { EngineState, EngineStateName } from "#app/types.ts";

import { ENGINE_STATE_NAMES } from "./helpers.ts";

await import("./state-all.ts");
const { breakButton, runButton } = await import("#app/controllers/run-buttons.ts");
const { runOn, takesRun } = await import("#app/lib/engine/predicates.ts");
const { startOffer } = await import("#app/controllers/start.ts");

const inState = (s: EngineStateName, more: object = {}) =>
  ({ s, reason: "download", ...more }) as unknown as EngineState;
const short = (st: EngineState, refusal: string | null = null) => {
  const b = runButton(st, refusal);
  return [b.label, ...(["disabled", "busy", "start"] as const).filter((k) => b[k])].join(" ");
};

test("Run in every state of the engine", () => {
  const table = Object.fromEntries(ENGINE_STATE_NAMES.map((s) => [s, short(inState(s))]));
  assert.deepEqual(table, {
    none: "Start engine start",
    "checking-lock": "Run disabled",
    "checking-cache": "Run disabled",
    asking: "Start engine start",
    declined: "Start engine start",
    downloading: "Starting… disabled",
    "starting-list": "Starting… disabled",
    "starting-worker": "Starting… disabled",
    ready: "Run",
    running: "Run busy",
    breaking: "Run disabled busy",
    waiting: "Run disabled busy",
    failed: "Start engine start",
    "failed-twice": "Not started disabled",
    "other-tab-idle": "Start engine start",
    "other-tab-taking": "Start engine disabled start",
  });
});

test("Run agrees with what a press does: it starts, runs or is off with startOffer and the machine", () => {
  for (const s of ENGINE_STATE_NAMES) {
    const st = inState(s);
    const button = runButton(st, null);
    const offer = startOffer(st);
    assert.equal(button.start && !button.disabled, offer !== null && offer !== "off", `${s}: starts`);
    assert.equal(!button.start && !button.disabled && !button.busy, takesRun(st), `${s}: runs`);
    assert.equal(button.busy, runOn(st), `${s}: busy`);
  }
});

test("a file that cannot run turns off only a Run that would run it, with the reason", () => {
  for (const s of ENGINE_STATE_NAMES) {
    const button = runButton(inState(s), "no");
    if (s === "ready") {
      assert.deepEqual([button.disabled, button.reason], [true, "no"]);
    } else {
      assert.deepEqual(button, runButton(inState(s), null), s);
    }
  }
});

test("Break in every state: live while a run can be stopped or reset, and it says when it resets", () => {
  const live = { running: "Break", breaking: "Stopping…", waiting: "Reset now" } as Partial<
    Record<EngineStateName, string>
  >;
  for (const s of ENGINE_STATE_NAMES) {
    const button = breakButton(inState(s), true);
    assert.equal(button.label, live[s] ?? "Break", s);
    assert.equal(button.live, s === "running" || s === "waiting", s);
    assert.equal(button.disabled, !button.live, s);
  }
  assert.equal(breakButton(inState("running"), false).label, "Break (reset)");
});
