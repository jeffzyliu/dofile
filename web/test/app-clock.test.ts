import assert from "node:assert/strict";
import { test } from "node:test";

import { isStartSlow, startClock } from "#app/state/clock.ts";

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

test("a start is slow once one stage has taken a minute; the next stage counts from its own start, and a run is never one", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 50_000 });
  const stop = startClock();
  const engine = writable(S.engine);
  engine.value = { s: "starting-worker", stage: "python", t0: 50_000, done: {} } as typeof engine.value;

  t.mock.timers.tick(59_900);
  assert.equal(isStartSlow.value, false);
  t.mock.timers.tick(100);
  assert.equal(isStartSlow.value, true);

  engine.value = { s: "starting-worker", stage: "files", t0: 110_000, done: {} } as typeof engine.value;
  assert.equal(isStartSlow.value, false);

  engine.value = { s: "running", t0: 0, run: { kind: "command" } } as typeof engine.value;
  assert.equal(isStartSlow.value, false);
  stop();
});
