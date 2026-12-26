import { batch } from "@preact/signals-core";

import { movedPath, within } from "#app/lib/files/paths.ts";
import { saveAs } from "#app/lib/files/save-as.ts";
import { baseName, extOf, freePath, joinPath, parentOf } from "#app/lib/files/tree.ts";

import { files } from "#app/state/files.ts";
import { addBanner, banners, say } from "#app/state/notices.ts";
import { runMoved } from "#app/state/run.ts";

import { StoreConflict } from "#engine/store.ts";
import { zipParts } from "#engine/zip.ts";

import { close, closeUnder, moved, retype, setAside, tabs } from "./documents.ts";
import { followEmptied, isOpenUnsaved } from "./file-follow.ts";
import { decodeText, noteNotText } from "./file-open.ts";
import type { Io, Turn } from "./file-turns.ts";
import { fileTurn } from "./file-turns.ts";
import { store } from "./store.ts";

const kindOf = (path: string) => {
  const ext = extOf(path);
  return ext === ".dta" ? "dta" : ext === ".png" ? null : "text"; // null: no tab, a graph
};

function* renameNow(io: Io, from: string, to: string): Turn<void> {
  if (from === to) return;

  // A run may have deleted a file whose tab is still open at the new name. With unsaved edits that tab keeps the name
  // taken; without, it closes.
  const leftTabs = tabs.value.filter((t) => within(t.path, to) && !within(t.path, from));
  const newPaths = new Set<string>();
  if (leftTabs.length) {
    const listed = yield* io.list();
    const there = listed.find((f) => f.path === to);

    if (there) throw new StoreConflict(`${to} already exists`, there);

    // a tab whose own file is gone moves too
    for (const { path } of [...listed, ...tabs.value]) if (within(path, from)) newPaths.add(movedPath(path, from, to));
  }

  // asked after the listing, so that what was typed meanwhile counts
  if (leftTabs.some((t) => isOpenUnsaved(t.path))) throw new StoreConflict(`${to} already exists`, null);

  const tabsAside = setAside(leftTabs.map((t) => t.path).filter((p) => newPaths.has(p)));
  let isRenamed = false;
  try {
    yield* io.rename(from, to);
    isRenamed = true;
  } finally {
    // not in a catch: a rename that times out ends this body with no error (file-turns.ts)
    if (isRenamed) tabsAside.close();
    else tabsAside.putBack();
  }

  const before = new Set(tabs.value.map((t) => t.path));
  runMoved(from, to); // so that the log's Go to line finds the file

  for (const b of banners.value)
    if (b.b === "reset" && b.run?.path !== undefined && within(b.run.path, from))
      addBanner({ ...b, run: { ...b.run, path: movedPath(b.run.path, from, to) } });

  // read before any tab moves, so that none shows its new name as the wrong kind meanwhile
  const reads = new Map<string, { was: string; text: string | null | Error }>();
  for (const t of tabs.value.filter((t) => within(t.path, from))) {
    const p = movedPath(t.path, from, to);
    if (kindOf(p) === "text" && willRetype(t.path, "text")) reads.set(p, { was: t.path, text: yield* readText(io, p) });
  }

  batch(() => {
    // the file was opened under its new name meanwhile: two tabs must not share a path
    for (const [p, { was }] of reads) if (!before.has(p) && tabs.value.some((t) => t.path === p)) close(was);

    for (const p of moved(from, to)) {
      const kind = kindOf(p);
      if (!willRetype(p, kind)) continue;
      if (kind === null) close(p);
      else if (kind === "dta") retype(p);
      else {
        const text = reads.get(p)?.text;
        if (text === undefined) continue;
        if (text instanceof Error) {
          console.warn(`[dofile] open ${p}: ${text.message}`);
          close(p);
          continue;
        }
        noteNotText(p, text);
        if (text === null) close(p);
        else retype(p, text);
      }
    }
  });
}

const willRetype = (path: string, kind: "text" | "dta" | null) => {
  const tab = tabs.value.find((t) => t.path === path);
  return !!tab && !tab.dirty && tab.kind !== kind;
};

function* readText(io: Io, path: string): Turn<string | null | Error> {
  try {
    return decodeText(yield* io.read(path), true);
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}

function* removeAll(io: Io, paths: string[]): Turn<void> {
  for (const p of paths) {
    yield* io.remove(p);
    closeUnder(p);
  }
}

export const fail = (what: string, said: string) => (e: unknown) => {
  console.warn(`[dofile] ${what}: ${(e as Error)?.message ?? e}`);
  say(said);
};

export async function renameEntry(from: string, to: string): Promise<void> {
  return fileTurn((io) => renameNow(io, from, to));
}

export const NEW_NAMES = { file: "untitled.do", folder: "folder" } as const;

export async function createEntry(kind: keyof typeof NEW_NAMES, dir = "", name?: string): Promise<string> {
  return fileTurn(function* (io) {
    const listed = yield* io.list();
    // a tab whose file is gone still holds its name
    const taken = [...listed, ...tabs.value].map((f) => f.path);
    const path = name === undefined ? freePath(dir, NEW_NAMES[kind], taken) : joinPath(dir, name);
    const there = listed.find((f) => f.path === path) ?? null;
    if (there || isOpenUnsaved(path) || (kind === "folder" && tabs.value.some((t) => t.path === path)))
      throw new StoreConflict(`${path} already exists`, there);

    if (kind === "file") {
      yield* io.write(path, new Uint8Array(0), "absent");
      followEmptied(path);
    } else yield* io.mkdir(path);
    return path;
  });
}

export async function deleteEntries(paths: string[]): Promise<void> {
  return fileTurn((io) => removeAll(io, paths));
}

export async function deleteAll(): Promise<void> {
  return fileTurn(function* (io) {
    const top = (yield* io.list()).filter((f) => !f.path.includes("/")).map((f) => f.path);
    yield* removeAll(io, top);
  });
}

export async function zipFolder(dir: string): Promise<File> {
  const infos = (await store.list()).filter((f) => within(f.path, dir));
  const cut = parentOf(dir) ? parentOf(dir).length + 1 : 0;
  const entries = await Promise.all(
    infos.map(async (f) => ({
      name: f.dir ? `${f.path.slice(cut)}/` : f.path.slice(cut),
      mtime: f.mtime,
      data: f.dir ? new Uint8Array(0) : new Uint8Array(await store.read(f.path)),
    })),
  );
  return new File(zipParts(entries), `${baseName(dir)}.zip`, { type: "application/zip" });
}

export async function downloadEntry(path: string): Promise<void> {
  const info = files.value.find((f) => f.path === path);
  try {
    if (info?.dir) saveAs(await zipFolder(path));
    else saveAs(new File([new Uint8Array(await store.read(path))], baseName(path)));
  } catch (e) {
    console.warn(`[dofile] download ${path}: ${(e as Error)?.message ?? e}`);
    say(`${baseName(path)} couldn't be downloaded`);
  }
}
