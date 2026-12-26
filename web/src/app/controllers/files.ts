// The file service: lists the store into `files`, tracks `fresh` and `persisted`, and adds the storage and
// download-failed banners. Views change files through the store itself; each change calls store.onChange, which lists
// the store again here. docs/design/SPEC.md, sections 3.1 and 7.

import type { FileChange, FileInfo, PendingRow } from "#engine/types.ts";

import { saveAs } from "#app/lib/files/save-as.ts";
import { baseName } from "#app/lib/files/tree.ts";

import { persisted, filesWriter as W } from "#app/state/files.ts";
import * as Notices from "#app/state/notices.ts";

import { keepFiles } from "#engine/lock.ts";

import { seenText, tabs } from "./documents.ts";
import type { Writer } from "./file-follow.ts";
import { followStored, replaceStored } from "./file-follow.ts";
import { fileTurn, turnsOn } from "./file-turns.ts";
import { SAMPLE_PATHS, seedSample } from "./sample.ts";

type Store = {
  list(): Promise<FileInfo[]>;
  zip(): Promise<File>;
  read(path: string): Promise<Uint8Array>;
  onChange: null | ((row: PendingRow) => void);
  blocked: boolean;
};
type KeptStorage = Parameters<typeof keepFiles>[0];

/** What one connectFiles was given, and what this visit did with it. */
type Connection = {
  store: Store;
  storage: KeptStorage; // navigator.storage, or the tests' own
  warned: boolean; // the storage banner was added in this visit
  // the sample's paths while the first visit writes them: those writes bring no storage banner; any other change made
  // meanwhile (an upload, a run) does
  seeding: ReadonlySet<string>;
};
let connection: Connection | null = null; // null until connectFiles

// the files changed (the page's change, `row`, or a run's): the storage banner, once per visit, if the browser may
// clear them
function changed(row?: PendingRow) {
  if (!connection || (row && connection.seeding.has(row.path)) || connection.warned || persisted.value !== false)
    return;
  connection.warned = true;
  Notices.addBanner({ b: "storage" });
}

// the read and what the tab does with it share a turn, so a Save or a rename cannot land between them
async function followOpen(path: string, by: Writer) {
  const textTab = () => tabs.value.some((t) => t.path === path && t.kind === "text");
  if (!textTab() || !connection) return;

  await fileTurn(function* (io) {
    if (!textTab()) return; // closed (or renamed) before the turn

    let bytes: Uint8Array;
    try {
      bytes = yield* io.read(path);
    } catch {
      // the store cannot give it now (or the other tab deleted it): nothing is known of a new version
      return;
    }

    if (!textTab()) return; // closed meanwhile
    followStored(path, bytes, by);
  });
}

/** Use `s` as the page's store (its changes list it again) and `manager` as the browser's storage manager. */
export function connectFiles(
  s: Store & Parameters<typeof turnsOn>[0],
  manager: KeptStorage = globalThis.navigator?.storage,
) {
  connection = { store: s, storage: manager, warned: false, seeding: new Set() };
  turnsOn(s);
  s.onChange = (row) => {
    changed(row);
    void refresh();
  };
}

/** The engine lock is this tab's: unblock the store, ask the browser to keep the files, list the store. After a take-over
 *  the open text tabs follow what the other tab saved. Nothing waits for the list or the tabs. */
export function own() {
  const mine = connection;
  if (!mine) return;

  mine.store.blocked = false;
  void keep(mine.storage);
  void refresh();
  for (const t of tabs.value) void followOpen(t.path, "other-tab");

  // Writing the sample is not a change of the visitor's, so it does not bring the storage banner before they have done
  // anything. seedSample never rejects.
  mine.seeding = new Set(SAMPLE_PATHS);
  void seedSample().finally(() => {
    mine.seeding = new Set();
  });
}

/** Another tab took the engine lock: this tab writes nothing from now on. */
export function block() {
  if (connection) connection.store.blocked = true;
}

/** List the store into `files`. A store that cannot be read leaves the list as it was (the reason goes to the console).
 *  A blocked tab does not list: the files are another tab's now (so a run that losing the lock cut lists nothing). */
export async function refresh() {
  const store = connection?.store;
  if (!store || store.blocked) return;
  try {
    W.files.value = await store.list();
  } catch (e) {
    console.warn(`[dofile] the file list: ${(e as Error)?.message ?? e}`);
  }
}

/** Ask the browser once to keep the files; `persisted` gets what persisted() says now, and again when persist()
 *  answers. */
export function keep(manager: KeptStorage = globalThis.navigator?.storage) {
  return keepFiles(manager, (kept) => {
    W.persisted.value = kept;
  });
}

/** After a run: `fresh` is what it created or changed, and the list is read again. An open text tab whose file the run
 *  rewrote follows it (file-follow.ts): with no unsaved edits it shows the run's version, if that is text;
 *  otherwise it keeps its text and the banner run-changed says so. A file the run deleted keeps its tab (a Save writes
 *  it again). */
export function afterRun(changes: FileChange[] | undefined) {
  const rewritten = (changes ?? []).filter((c) => c.status !== "removed");
  W.fresh.value = new Set(rewritten.map((c) => c.name));
  if (changes?.length) changed();
  return Promise.all([refresh(), ...rewritten.map((c) => followOpen(c.name, undefined))]);
}

/** The run-changed banner's Reload: the text tab `path` shows the store's copy of the file, written by `by`, and its edits
 *  go, as the visitor just asked. What they type before that copy is read stays, and so does a tab whose copy cannot be
 *  read (a toast says so) or is not text. True when the banner has nothing more to say; false when the tab kept its
 *  text. */
export async function reloadFromStore(path: string, by: Writer): Promise<boolean> {
  const seen = seenText(path); // now, not when the turn comes
  if (!connection || !seen) return true;

  try {
    return await fileTurn(function* (io) {
      return replaceStored(path, yield* io.read(path), seen, { by, notText: "keep" });
    });
  } catch (e) {
    // the store refused the read, or did not answer it in time
    if (!seenText(path)) return true; // closed or renamed meanwhile
    console.warn(`[dofile] reload ${path}: ${(e as Error)?.message ?? e}`);
    Notices.showToast(`Couldn't reload ${baseName(path)}: the file can't be read.`, "error");
    return false;
  }
}

/** "Download all (.zip)": made in the page from the store, with or without an engine. Never rejects.
 *  @returns true once the zip is handed to the browser; false with no file in the store (folders do not count: no zip,
 *  no message, the buttons are disabled then) or when the store cannot be read (the banner `download-failed`, the live
 *  region and the console say so). A later download that works removes the banner. */
export async function downloadAll(): Promise<boolean> {
  const store = connection?.store;
  if (!store) return false;

  try {
    // nothing to download: no empty zip
    if (!(await store.list()).some((f) => !f.dir)) return false;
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
