import type { FileInfo } from "#app/types.ts";

import { fromBase64 } from "#app/lib/files/bytes.ts";
import { within } from "#app/lib/files/paths.ts";

import { showToast } from "#app/state/notices.ts";
import { saved } from "#app/state/saved.ts";

import { openFile } from "./file-open.ts";
import { fileTurn } from "./file-turns.ts";
import { upload } from "./file-upload.ts";
import { SAMPLE } from "./sample-files.ts";
import { store } from "./store.ts";

const MARK = "dofile.sample";
const STARTED = "started";
const DONE = "1";

const isOfSample = (f: FileInfo) =>
  sampleFiles().some((s) =>
    f.dir ? s.path !== f.path && within(s.path, f.path) : s.path === f.path && s.bytes.length === f.size,
  );

/** False when the store holds anything but what a seed cut short left there. */
async function put(): Promise<boolean> {
  return fileTurn(function* (io) {
    const stored = yield* io.list();
    if (stored.length && !(saved.get(MARK) === STARTED && stored.every(isOfSample))) return false;

    saved.set(MARK, STARTED);
    const paths = new Set(stored.map((f) => f.path));
    for (const f of sampleFiles()) if (!paths.has(f.path)) yield* io.write(f.path, f.bytes, "absent");
    return true;
  });
}

const SAMPLE_MAIN = "analysis.do";
export const SAMPLE_PATHS: readonly string[] = SAMPLE.map((f) => f.path);

export const sampleFiles = (): { path: string; bytes: Uint8Array }[] =>
  SAMPLE.map((f) => ({
    path: f.path,
    bytes: f.base64 !== undefined ? fromBase64(f.base64) : new TextEncoder().encode(f.text),
  }));

/** Once per browser: a visitor who deleted every file does not get the sample back. */
export async function seedSample(): Promise<boolean> {
  try {
    if (!globalThis.location) return false; // the Node tests
    const q = new URLSearchParams(globalThis.location.search);
    if (q.has("test") && !q.has("sample")) return false;
    if (saved.get(MARK) === DONE || store.blocked) return false;

    if (!(await put())) {
      saved.set(MARK, DONE);
      return false;
    }

    // only now, so that a seed cut short is tried again
    saved.set(MARK, DONE);
    await openFile(SAMPLE_MAIN);
    return true;
  } catch (e) {
    console.warn(`[dofile] the sample: ${(e as Error)?.message ?? e}`);
    return false;
  }
}

export async function restoreSample(): Promise<void> {
  try {
    await upload(
      sampleFiles().map((f) => ({ path: f.path, data: f.bytes })),
      "sample",
    );

    // asks the store: the file list may be a moment old
    if (
      await store.read(SAMPLE_MAIN).then(
        () => true,
        () => false,
      )
    ) {
      await openFile(SAMPLE_MAIN);
    }
  } catch (e) {
    console.warn(`[dofile] restore the sample: ${(e as Error)?.message ?? e}`);
    showToast("Couldn't restore the sample", "error");
  }
}
