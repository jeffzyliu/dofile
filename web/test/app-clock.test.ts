// The clock of the run, Break and start timers (src/app/state/clock.ts).

import assert from "node:assert/strict";
import { test } from "node:test";

import { startClock } from "#app/state/clock.ts";

import { S, useWiring, writable } from "./wiring.ts";

useWiring();

test("the clock ticks only while a run or a load is on, starts each from the true time, and is still once stopped", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 50_000 });
  const stop = startClock();
  t.mock.timers.tick(1000);
  assert.notEqual(S.now.value, 51_000, "no run: it stands still");

  const engine = writable(S.engine);
  engine.value = { s: "running", t0: 51_000, run: { kind: "command" } } as typeof engine.value;
  assert.equal(S.now.value, 51_000);
  t.mock.timers.tick(300);
  assert.equal(S.secondsSince(51_000), 0.3);

  engine.value = { s: "ready" } as typeof engine.value;
  t.mock.timers.tick(1000);
  assert.equal(S.now.value, 51_300);

  engine.value = { s: "running", t0: 52_300, run: { kind: "command" } } as typeof engine.value;
  stop();
  t.mock.timers.tick(1000);
  assert.equal(S.now.value, 52_300);

  const stopAgain = startClock();
  engine.value = { s: "starting-worker", stage: "python", t0: 52_300, done: {} } as typeof engine.value;
  const from = S.now.value;
  t.mock.timers.tick(100);
  assert.equal(S.now.value, from + 100, "a load ticks too");
  stopAgain();
});
