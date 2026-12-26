// An open matrix belongs to the results it was read for: after another run its values could be another model's.

import type { Results } from "#app/types.ts";

import type { ResultRow } from "#app/lib/output/format.ts";
import { copiedNote, full, hasValues, matrixTsv } from "#app/lib/output/format.ts";

import { showToast } from "#app/state/notices.ts";
import type { OpenMatrix } from "#app/state/output.ts";
import { copiedRow, openMatrices } from "#app/state/output.ts";
import { macros, results } from "#app/state/run.ts";

import { copyText } from "#app/controllers/clip.ts";
import { call } from "#app/controllers/engine.ts";

function setMatrix(name: string, m: OpenMatrix | null) {
  const next = { ...openMatrices.value };
  if (m) next[name] = m;
  else delete next[name];
  openMatrices.value = next;
}

const CHANGED = "changed"; // the results are no longer `rs`

async function fetchMatrix(name: string, rs: Results): Promise<OpenMatrix | typeof CHANGED> {
  try {
    const m = await call("matrix", { name, runId: rs.runId });
    if ("changed" in m) return CHANGED;
    return hasValues(m) ? { for: rs, status: "ready", matrix: m } : { for: rs, status: "error", message: m.error };
  } catch {
    return { for: rs, status: "error", message: NO_ENGINE };
  }
}

/** Whether it was copied. A closed matrix is read without opening it. */
async function copyMatrix(name: string, done: string): Promise<boolean> {
  const rs = results.value;
  const open = matrixFor(name, rs);
  if (open?.status === "ready") return copyText(matrixTsv(open.matrix), done);

  const entry = rs ? await fetchMatrix(name, rs) : null;
  if (entry === CHANGED || (entry?.status === "ready" && results.value !== rs)) {
    showToast("The results changed: copy again", "error");
    return false;
  }

  if (entry?.status === "ready") return copyText(matrixTsv(entry.matrix), done);
  showToast("Couldn't read the matrix", "error");
  return false;
}

const copiedTimer: { id?: ReturnType<typeof setTimeout> } = {};

export const NO_ENGINE = "the engine isn't running";
export const COPIED_MS = 2000; // as on the landing page

/** Null: not opened, or opened for earlier results. */
export const matrixFor = (name: string, rs: Results | null): OpenMatrix | null => {
  const m = openMatrices.value[name];
  return m && m.for === rs ? m : null;
};

export const closeMatrix = (name: string) => setMatrix(name, null);

/** Null: hidden, or the results changed, while it was read. */
export async function readMatrix(name: string): Promise<OpenMatrix | null> {
  const rs = results.value;
  if (!rs) return null;

  const loading: OpenMatrix = { for: rs, status: "loading" };
  setMatrix(name, loading);
  const entry = await fetchMatrix(name, rs);

  if (openMatrices.value[name] !== loading) return null;
  if (entry === CHANGED) {
    setMatrix(name, null);
    showToast("The results changed: open it again", "error");
    return null;
  }

  if (results.value !== rs) return null;

  setMatrix(name, entry);
  return entry;
}

export async function copyRow(row: ResultRow) {
  // taken now, before a newer run can land
  const copied = { key: row.key, for: results.value, macros: macros.value };
  const done =
    row.matrix !== undefined ? copyMatrix(row.matrix, copiedNote(row)) : copyText(full(row.value), copiedNote(row));
  if (!(await done)) return;
  copiedRow.value = copied;
  clearTimeout(copiedTimer.id);
  copiedTimer.id = setTimeout(() => {
    copiedRow.value = null;
  }, COPIED_MS);
}
