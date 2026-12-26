// Keeps the screen awake while the engine works: a phone that locks suspends the page, and the browser may discard it.

import type { ReadonlySignal } from "@preact/signals-core";

import type { EngineState, EngineStateName } from "#app/types.ts";

import { engine as engineState } from "#app/state/engine.ts";

type WakeLockLike = { request(type: "screen"): Promise<WakeLockSentinel> };

type VisibilityDocument = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;

export const WAKE_LOCK: Record<EngineStateName, boolean> = {
  "checking-lock": false,
  "checking-cache": false,
  none: false,
  asking: false,
  declined: false,
  downloading: true,
  "starting-list": true,
  "starting-worker": true,
  ready: false,
  running: true,
  breaking: true,
  waiting: true,
  failed: false,
  "failed-twice": false,
  "other-tab-idle": false,
  "other-tab-taking": false,
};

export const wantsWakeLock = (name: EngineStateName): boolean => WAKE_LOCK[name];

/** The browser also lets the lock go by itself (page hidden, low battery), so this asks again when it can. */
export function watchWakeLock({
  wakeLock = globalThis.navigator?.wakeLock,
  doc = globalThis.document,
  engine = engineState,
}: {
  wakeLock?: WakeLockLike | null;
  doc?: VisibilityDocument | null;
  engine?: ReadonlySignal<EngineState>;
} = {}): { stop: () => void } {
  if (!wakeLock || !doc) return { stop: () => {} };

  let held: WakeLockSentinel | null = null;
  let pending = false;
  let stopped = false;
  const wanted = () => !stopped && wantsWakeLock(engine.value.s);

  const drop = (sentinel: WakeLockSentinel) => {
    sentinel.release().catch(() => {});
  };

  const sync = () => {
    if (!wanted()) {
      if (held) {
        const sentinel = held;
        held = null; // first, so that our own release is not taken for the browser's
        drop(sentinel);
      }
      return;
    }
    if (held || pending || doc.visibilityState !== "visible") return;

    pending = true;
    wakeLock.request("screen").then(
      (sentinel) => {
        pending = false;
        if (!wanted() || held) return drop(sentinel);
        held = sentinel;
        sentinel.addEventListener("release", () => {
          if (held !== sentinel) return;
          held = null;
          sync();
        });
      },
      () => {
        pending = false;
      },
    );
  };

  doc.addEventListener("visibilitychange", sync);

  const unsubscribe = engine.subscribe(sync);

  return {
    stop: () => {
      stopped = true;
      unsubscribe();
      doc.removeEventListener("visibilitychange", sync);
      sync();
    },
  };
}
