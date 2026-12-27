// One clock for the run, Break and start timers, so that they agree. It ticks only while one of them shows.

import type { ReadonlySignal } from "@preact/signals-core";
import { computed, effect, signal } from "@preact/signals-core";

import type { EngineStateOf } from "#app/types.ts";
import { BREAK_GRACE_MS } from "#engine/types.ts";

import { engineLoading, runOn } from "#app/lib/engine/predicates.ts";

import { engine } from "./engine.ts";

const TICK_MS = 100;
const SLOW_START_S = 60; // in one stage

const time = signal(Date.now());

export const now: ReadonlySignal<number> = time;

export function startClock(): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  const stopTimer = () => {
    clearInterval(timer);
    timer = undefined;
  };

  const stopEffect = effect(() => {
    const on = runOn(engine.value) || engineLoading(engine.value);

    // a new state starts from the true time, not up to one tick late
    if (on) time.value = Date.now();
    if (!on) {
      stopTimer();
    } else if (timer === undefined) {
      timer = setInterval(() => {
        time.value = Date.now();
      }, TICK_MS);
    }
  });

  return () => {
    stopEffect();
    stopTimer();
  };
}

export const secondsSince = (t0: number) => Math.max(0, (now.value - t0) / 1000);

/** Nothing ends a start that hangs, since a slow device may still finish: the page only says so. */
export const isStartSlow: ReadonlySignal<boolean> = computed(() => {
  const st = engine.value;
  return engineLoading(st) && secondsSince(st.t0) >= SLOW_START_S;
});

export const secondsToReset = (st: EngineStateOf<"breaking">) =>
  Math.max(0, Math.ceil((st.resetAt - now.value) / 1000));

export const secondsSinceBreak = (st: EngineStateOf<"breaking">) => (now.value - (st.resetAt - BREAK_GRACE_MS)) / 1000;
