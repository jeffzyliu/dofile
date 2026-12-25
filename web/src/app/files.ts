// The file service: lists the store into `files`, tracks `fresh` and `persisted`, and adds the storage and
// download-failed banners. Views change files through the store itself; each change calls store.onChange, which lists
// the store again here. docs/design/SPEC.md, sections 3.1 and 7.

import type { FileChange, FileInfo, PendingRow } from "#engine/types.ts";

import { saveAs } from "#app/lib/files/save-as.ts";

import { persisted, filesWriter as W } from "#app/state/files.ts";
import * as Notices from "#app/state/notices.ts";

import { keepFiles } from "#engine/tab.ts";

import { ranOver, tabs } from "#app/editor/documents.ts";
import { decodeText } from "#app/files/open.ts";
import { fileTurn, turnsOn } from "#app/files/turns.ts";
import { reloadTab } from "#app/files/upload.ts";

import { SAMPLE_PATHS, seedSample } from "./sample.ts";

type Store = {
  list(): Promise<FileInfo[]>;
  zip(): Promise<File>;
  read(path: string): Promise<Uint8Array>;
  onChange: null | ((row: PendingRow) => void);
  blocked: boolean;
};
type Storage = Parameters<typeof keepFiles>[0];

let store: Store | null = null;
let storage: Storage; // navigator.storage, or the tests' own
let warned = false; // the storage banner was added in this visit
// the sample's paths while the first visit writes them: those writes bring no storage banner; any other change made
// meanwhile (an upload, a run) does
let seeding: ReadonlySet<string> = new Set();

/** Use `s` as the page's store (its changes list it again) and `manager` as the browser's storage manager. */
export function connectFiles(
  s: Store & Parameters<typeof turnsOn>[0],
  manager: Storage = globalThis.navigator?.storage,
) {
  store = s;
  turnsOn(s);
  storage = manager;
  warned = false;
  s.onChange = (row) => {
    changed(row);
    refresh();
  };
}

/** The tab lock is this tab's: unblock the store, ask the browser to keep the files, list the store. After a take-over
 *  the open text tabs follow what the other tab saved. Nothing waits for the list or the tabs. */
export function own() {
  if (!store) return;
  store.blocked = false;
  keep(storage);
  refresh();
  for (const t of tabs.value) void followOpen(t.path, "other-tab");

  // Writing the sample is not a change of the visitor's, so it does not bring the storage banner before they have done
  // anything. seedSample never rejects.
  seeding = new Set(SAMPLE_PATHS);
  seedSample().finally(() => {
    seeding = new Set();
  });
}

/** Another tab took the tab lock: this tab writes nothing from now on. */
export function block() {
  if (store) store.blocked = true;
}

// the files changed (the page's change, `row`, or a run's): the storage banner, once per visit, if the browser may
// clear them
function changed(row?: PendingRow) {
  if ((row && seeding.has(row.path)) || warned || persisted.value !== false) return;
  warned = true;
  Notices.addBanner({ b: "storage" });
}

/** List the store into `files`. A store that cannot be read leaves the list as it was (the reason goes to the console).
 *  A blocked tab does not list: the files are another tab's now (so a run that losing the lock cut lists nothing). */
export async function refresh() {
  if (!store || store.blocked) return;
  try {
    W.files.value = await store.list();
  } catch (e) {
    console.warn(`[dofile] the file list: ${(e as Error)?.message ?? e}`);
  }
}

/** Ask the browser once to keep the files; `persisted` gets what persisted() says now, and again when persist()
 *  answers. */
export function keep(manager: Storage = globalThis.navigator?.storage) {
  return keepFiles(manager, (kept) => {
    W.persisted.value = kept;
  });
}

/** After a run: `fresh` is what it created or changed, and the list is read again. An open text tab whose file the run
 *  rewrote follows it (documents.ts ranOver): with no unsaved edits it shows the run's version, if that is text;
 *  otherwise it keeps its text and the banner run-changed says so. A file the run deleted keeps its tab (a Save writes
 *  it again). */
export function afterRun(changes: FileChange[] | undefined) {
  const rewritten = (changes ?? []).filter((c) => c.status !== "removed");
  W.fresh.value = new Set(rewritten.map((c) => c.name));
  if (changes?.length) changed();
  return Promise.all([refresh(), ...rewritten.map((c) => followOpen(c.name, "run"))]);
}

// the read and what the tab does with it share a turn, so a Save or a rename cannot land between them
async function followOpen(path: string, writer: "run" | "other-tab") {
  const textTab = () => tabs.value.some((t) => t.path === path && t.kind === "text");
  if (!textTab() || !store) return;
  await fileTurn(function* (io) {
    if (!textTab()) return; // closed (or renamed) before the turn
    let bytes: Uint8Array;
    try {
      bytes = yield* io.read(path);
    } catch {
      return; // the store cannot give it now (or the other tab deleted it): nothing is known of a new version
    }
    if (!textTab()) return; // closed meanwhile
    // a Save pressed after a take-over and before this read was pressed without knowing of the other tab's version
    const did = ranOver(path, decodeText(bytes, true), { cancelsSave: writer === "other-tab" });
    if (did !== "kept") return;
    Notices.addBanner(writer === "run" ? { b: "run-changed", path } : { b: "run-changed", path, by: writer });
  });
}

/** The text tab `path` shows the store's copy of the file. A copy that cannot be read or is not text changes nothing. */
export async function reloadFromStore(path: string): Promise<void> {
  if (!store) return;
  await fileTurn(function* (io) {
    let bytes: Uint8Array;
    try {
      bytes = yield* io.read(path);
    } catch {
      return; // the store cannot give it now
    }
    reloadTab(path, bytes, "keep");
  });
}

/** "Download all (.zip)": made in the page from the store, with or without an engine. Never rejects.
 *  @returns true once the zip is handed to the browser; false with no file in the store (folders do not count: no zip,
 *  no message, the buttons are disabled then) or when the store cannot be read (the banner `download-failed`, the live
 *  region and the console say so). A later download that works removes the banner. */
export async function downloadAll(): Promise<boolean> {
  if (!store) return false;
  try {
    if (!(await store.list()).some((f) => !f.dir)) return false; // nothing to download: no empty zip
    saveAs(await store.zip());
    Notices.dismiss({ b: "download-failed" });
    return true;
  } catch (e) {
    console.warn(`[dofile] download all: ${(e as Error)?.message ?? e}`);
    Notices.addBanner({ b: "download-failed" });
    Notices.say("Your files couldn't be downloaded");
    return false;
  }
}
