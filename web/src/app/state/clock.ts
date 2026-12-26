// The clock the run, Break and start timers count with, so they agree (docs/design/SPEC.md, S 9): `now` (Date.now(), as
// the engine states' t0) ticks every 100 ms while a timer shows, and stands still otherwise. The download dialog keeps
// its own (views/dialogs/download-clock.ts).
import type { ReadonlySignal } from "@preact/signals-core";
import { effect, signal } from "@preact/signals-core";

import type { EngineStateOf } from "#app/types.ts";
import { BREAK_GRACE_MS } from "#engine/types.ts";

import { engineLoading, runOn } from "#app/lib/engine/predicates.ts";

import { engine } from "./engine.ts";

const TICK_MS = 100; // how often a running timer is redrawn

const time = signal(Date.now());

export const now: ReadonlySignal<number> = time;

/** Tick while a run or a load is on. Returns the stop. */
export function startClock(): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  const stopTimer = () => {
    clearInterval(timer);
    timer = undefined;
  };

  const stopEffect = effect(() => {
    const on = runOn(engine.value) || engineLoading(engine.value);

    // each new state starts from the true time, not up to one tick late
    if (on) time.value = Date.now();
    if (!on) stopTimer();
    else if (timer === undefined)
      timer = setInterval(() => {
        time.value = Date.now();
      }, TICK_MS);
  });

  return () => {
    stopEffect();
    stopTimer();
  };
}

/** Seconds since `t0` (a run's start, a stage's start), by the ticking clock. */
export const secondsSince = (t0: number) => Math.max(0, (now.value - t0) / 1000);

/** While Break waits for a command: the whole seconds left before the engine is reset ("resets in 4 s"). */
export const secondsToReset = (st: EngineStateOf<"breaking">) =>
  Math.max(0, Math.ceil((st.resetAt - now.value) / 1000));

/** While Break waits for a command: the seconds since Break was pressed (`resetAt` is that moment plus the grace). */
export const secondsSinceBreak = (st: EngineStateOf<"breaking">) => (now.value - (st.resetAt - BREAK_GRACE_MS)) / 1000;
