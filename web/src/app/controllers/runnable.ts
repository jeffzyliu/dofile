// This is only about the Run controls: a typed `do x.txt` still works, as in Stata.

import type { ReadonlySignal } from "@preact/signals-core";
import { computed } from "@preact/signals-core";

import type { EngineState } from "#app/types.ts";

import { takesRun } from "#app/lib/engine/predicates.ts";
import { extOf } from "#app/lib/files/tree.ts";

import { activeTab } from "./documents.ts";

export const NOT_RUNNABLE = "Only .do and .ado files can run";

export function runRefusal(path: string | null): string | null {
  if (path === null) return null;
  const ext = extOf(path);
  return ext === ".do" || ext === ".ado" ? null : NOT_RUNNABLE;
}

export const activeRunRefusal: ReadonlySignal<string | null> = computed(() => runRefusal(activeTab.value));

export const canRunFile = (st: EngineState, path: string | null): boolean => takesRun(st) && runRefusal(path) === null;
