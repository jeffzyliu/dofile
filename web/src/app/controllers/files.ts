import type { FileChange, FileInfo, PendingRow } from "#engine/types.ts";

import { saveAs } from "#app/lib/files/save-as.ts";
import { baseName } from "#app/lib/files/tree.ts";

import { persisted, filesWriter as W } from "#app/state/files.ts";
import * as Notices from "#app/state/notices.ts";

import { keepFiles } from "#engine/keep-files.ts";
import { isNoSuchFile } from "#engine/store.ts";

import { gotUnreadFile, mayGetFile, seenText, tabs, textTabPaths } from "./documents.ts";
import type { Writer } from "./file-follow.ts";
import { followStored, replaceStored } from "./file-follow.ts";
import { fileTurn, turnsOn } from "./file-turns.ts";
import { restoreTabs } from "./open-tabs.ts";
import { SAMPLE_PATHS, seedSample } from "./sample.ts";

type Store = {
  list(): Promise<FileInfo[]>;
  zip(): Promise<File>;
  read(path: string): Promise<Uint8Array>;
  onChange: null | ((row: PendingRow) => void);
  blocked: boolean;
};
type KeptStorage = Parameters<typeof keepFiles>[0];

type Connection = {
  store: Store;
  storage: KeptStorage;
  warned: boolean;
  // the sample's paths while the first visit writes them: they bring no storage banner
  seeding: ReadonlySet<string>;
};
let connection: Connection | null = null;

function changed(row?: PendingRow) {
  if (!connection || (row && connection.seeding.has(row.path)) || connection.warned || persisted.value !== false) {
    return;
  }
  connection.warned = true;
  Notices.addBanner({ b: "storage" });
}

async function followOpen(path: string, by: Writer) {
  const textTab = () => tabs.value.some((t) => t.path === path && t.kind === "text");
  if (!textTab() || !connection) return;

  await fileTurn(function* (io) {
    if (!textTab()) return;

    let bytes: Uint8Array;
    try {
      bytes = yield* io.read(path);
    } catch {
      return;
    }

    if (!textTab()) return;
    followStored(path, bytes, by);
  }).catch((e) => {
    console.warn(`[dofile] follow ${path}: ${(e as Error)?.message ?? e}`);
  });
}

/** Every open text tab, by the name it has when its turn comes: a rename may have moved the run's file meanwhile. */
async function followRun() {
  const follow = (pathsNow: () => string[]) =>
    fileTurn(function* (io) {
      for (const path of pathsNow()) {
        let bytes: Uint8Array;
        try {
          bytes = yield* io.read(path);
        } catch (e) {
          if (!isNoSuchFile(e)) console.warn(`[dofile] follow ${path}: ${(e as Error)?.message ?? e}`);
          continue;
        }
        followStored(path, bytes, mayGetFile(path) ? "rename" : undefined);
      }
    }).catch((e) => {
      console.warn(`[dofile] follow the run: ${(e as Error)?.message ?? e}`);
    });

  // A turn for each tab, so that a read the store never answers holds up no other. All are asked for now, ahead of a
  // Save pressed later.
  const tabPaths = textTabPaths();
  const pathsOf = (pathNow: () => string | null) => [pathNow()].filter((p) => p !== null);
  const isFollowed = (path: string) => tabPaths.some((pathNow) => pathNow() === path);
  // a rename in progress has set these tabs aside
  const others = () =>
    textTabPaths()
      .flatMap(pathsOf)
      .filter((p) => !isFollowed(p));
  await Promise.all([...tabPaths.map((pathNow) => follow(() => pathsOf(pathNow))), follow(others)]);
}

/** Asks the store about every waiting tab, whatever was renamed: a folder's rename may have moved the tab meanwhile. */
async function followLateRenames() {
  const waiting = () => tabs.value.map((t) => t.path).filter(mayGetFile);
  if (!waiting().length) return;

  let unread: string | null = null;
  const giveUp = (e: unknown) => {
    if (unread === null) return;
    console.warn(`[dofile] follow ${unread}: ${(e as Error)?.message ?? e}`);
    gotUnreadFile(unread);
    Notices.addBanner({ b: "run-changed", path: unread, by: "rename" });
  };

  await fileTurn(function* (io) {
    for (const path of waiting()) {
      unread = path;
      try {
        if (yield* io.info(path)) followStored(path, yield* io.read(path), "rename");
      } catch (e) {
        giveUp(e);
      }
      unread = null;
    }
  }).catch(giveUp);
}

export function connectFiles(
  s: Store & Parameters<typeof turnsOn>[0],
  manager: KeptStorage = globalThis.navigator?.storage,
) {
  connection = { store: s, storage: manager, warned: false, seeding: new Set() };
  turnsOn(s);
  s.onChange = (row) => {
    changed(row);
    void refresh();
    if (row?.op === "rename") void followLateRenames();
  };
}

export function own() {
  const mine = connection;
  if (!mine) return;

  mine.store.blocked = false;
  void keep(mine.storage);
  void refresh();
  // after a take-over: the other tab may have saved newer versions
  for (const t of tabs.value) void followOpen(t.path, "other-tab");

  mine.seeding = new Set(SAMPLE_PATHS);
  void seedSample()
    .finally(() => {
      mine.seeding = new Set();
    })
    .then(restoreTabs);
}

export function block() {
  if (connection) connection.store.blocked = true;
}

export async function refresh() {
  const store = connection?.store;
  if (!store || store.blocked) return;
  try {
    W.files.value = await store.list();
  } catch (e) {
    console.warn(`[dofile] the file list: ${(e as Error)?.message ?? e}`);
  }
}

export function keep(manager: KeptStorage = globalThis.navigator?.storage) {
  return keepFiles(manager, (kept) => {
    W.persisted.value = kept;
  });
}

/** `changes` is undefined for a run that was cut: its files may be stored, and nobody was told which. */
export function afterRun(changes: FileChange[] | undefined) {
  const rewritten = (changes ?? []).filter((c) => c.status !== "removed");
  W.fresh.value = new Set(rewritten.map((c) => c.name));
  if (changes?.length) changed();

  const mayHaveWritten = changes === undefined ? !connection?.store.blocked : rewritten.length > 0;
  return Promise.all([refresh(), mayHaveWritten ? followRun() : undefined]);
}

/** False when the tab kept its text, so that the banner stays. */
export async function reloadFromStore(path: string, by: Writer): Promise<boolean> {
  const seen = seenText(path); // now, not when the turn comes: what is typed meanwhile is kept
  if (!connection || !seen) return true;

  try {
    return await fileTurn(function* (io) {
      return replaceStored(path, yield* io.read(path), seen, { by, notText: "keep" });
    });
  } catch (e) {
    if (!seenText(path)) return true;
    console.warn(`[dofile] reload ${path}: ${(e as Error)?.message ?? e}`);
    Notices.showToast(`Couldn't reload ${baseName(path)}: the file can't be read.`, "error");
    return false;
  }
}

export async function downloadAll(): Promise<boolean> {
  const store = connection?.store;
  if (!store) return false;

  try {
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
