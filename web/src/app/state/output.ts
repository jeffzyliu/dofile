// Kept outside the views, so that a tab drawn again after a layout change comes back as it was.

import type { ReadonlySignal } from "@preact/signals-core";
import { signal } from "@preact/signals-core";

import type { Macros, Matrix, Results } from "#engine/types.ts";

interface DtaVariable {
  name: string;
  label: string | null;
  type: string;
  format: string;
}

interface DtaInfo {
  key: string; // the file's size and time when it was asked about
  result: { nobs: number; nvars: number; variables: DtaVariable[] } | { error: string };
}

const picked = signal<string | null>(null);
export const pickedVar: ReadonlySignal<string | null> = picked;
export function pickVar(name: string | null) {
  picked.value = name;
}
export const filterText = signal("");
export const focusVar = signal<string | null>(null);
// by "observation:variable"
export const openCells = signal<ReadonlySet<string>>(new Set());
export const loadingRows = signal(false);

// by group id; a group not here has its own default
export const folds = signal<Readonly<Record<string, boolean>>>({});
// with what it was copied from, so that a newer run's row of the same name is not marked
export const copiedRow = signal<{ key: string; for: Results | null; macros: Macros | null } | null>(null);

/** `for`: the results it was read for. After another run its values could be another model's, so it is not shown. */
export type OpenMatrix =
  | { for: Results; status: "loading" }
  | { for: Results; status: "ready"; matrix: Exclude<Matrix, { error: string }> }
  | { for: Results; status: "error"; message: string };
export const openMatrices = signal<Readonly<Record<string, OpenMatrix>>>({});

export const dtaInfo = signal<Readonly<Record<string, DtaInfo>>>({});
