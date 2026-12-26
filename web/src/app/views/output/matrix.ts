// The Results tab's matrices: the read protocol (a request, its answer, the answer that is stale, the error) and the
// copy check's timer. An open matrix and the copied check belong to the `results` they were read for (state/output.ts,
// openMatrices and copiedRow): after another run they are gone (the values could be another model's).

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

const CHANGED = "changed"; // fetchMatrix's answer when the engine's results are no longer `rs`

/** Ask the engine for matrix `name` as it stands for `rs`. */
async function fetchMatrix(name: string, rs: Results): Promise<OpenMatrix | typeof CHANGED> {
  try {
    const m = await call("matrix", { name, runId: rs.runId });
    if ("changed" in m) return CHANGED;
    return hasValues(m) ? { for: rs, status: "ready", matrix: m } : { for: rs, status: "error", message: m.error };
  } catch {
    return { for: rs, status: "error", message: NO_ENGINE };
  }
}

/** Copy a matrix as tab-separated text; `done` is the toast. An open matrix is copied as it is; a closed one is read
 *  without opening it. Resolves whether it was copied. */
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
export const COPIED_MS = 2000; // as the landing page's Copy (src/site/site.ts)

/** The matrix `name` ("e(b)") as it was read for `rs`, or null: not opened, or opened for earlier results. */
export const matrixFor = (name: string, rs: Results | null): OpenMatrix | null => {
  const m = openMatrices.value[name];
  return m && m.for === rs ? m : null;
};

/** Hide matrix `name`. A read still on its way leaves it hidden. */
export const closeMatrix = (name: string) => setMatrix(name, null);

/** Read matrix `name` of the current results from the engine and open it. Resolves the entry written (null when the
 *  results changed meanwhile and the answer is not for them: a toast says so). */
export async function readMatrix(name: string): Promise<OpenMatrix | null> {
  const rs = results.value;
  if (!rs) return null;

  const loading: OpenMatrix = { for: rs, status: "loading" };
  setMatrix(name, loading);
  const entry = await fetchMatrix(name, rs);

  // hidden (or read again) while it was loading: leave it so
  if (openMatrices.value[name] !== loading) return null;
  if (entry === CHANGED) {
    setMatrix(name, null);
    showToast("The results changed: open it again", "error");
    return null;
  }

  // another run replaced the results: this answer is for the old ones
  if (results.value !== rs) return null;

  setMatrix(name, entry);
  return entry;
}

/** Copy a row (a matrix as a whole); once copied, its icon is a check for COPIED_MS. */
export async function copyRow(row: ResultRow) {
  // the run's, before a newer run can land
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
