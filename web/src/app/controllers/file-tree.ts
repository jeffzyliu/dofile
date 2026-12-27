import type { ReadonlySignal } from "@preact/signals-core";
import { signal } from "@preact/signals-core";

import { within } from "#app/lib/files/paths.ts";
import { folderOrAbove, parentOf, treeRows } from "#app/lib/files/tree.ts";

import { files } from "#app/state/files.ts";
import type { From } from "#app/state/focus-targets.ts";
import { ask, cancel, focusRequest, fromAnywhere, fromNothing, shownElement } from "#app/state/focus-targets.ts";

// a rename field that goes leaves the focus on nothing
const fromTree: From = (at) => fromNothing(at) || !!at?.closest('[role="tree"]');

const pathInTabOrder = signal<string | null>(null);
const dirOfNewFiles = signal("");

export const folded = signal<ReadonlySet<string>>(new Set());
export const rovingPath: ReadonlySignal<string | null> = pathInTabOrder;
export function setRovingPath(path: string | null) {
  pathInTabOrder.value = path;
}
/** Where a new file goes; "" is the top. */
export const currentDir: ReadonlySignal<string> = dirOfNewFiles;
export function setCurrentDir(dir: string) {
  dirOfNewFiles.value = dir;
}

export const treeShown = () => !!shownElement("tree")?.closest('[role="tree"]');

export function focusRow(path: string) {
  setRovingPath(path);
  ask("tree", { key: path, from: fromTree });
}

export function focusTree(anywhere = false) {
  ask("tree", { from: anywhere ? fromAnywhere : fromTree });
}

/** The visible row that takes a deleted one's place: the next that stays, else the one above; null for none. */
export function rowBeside(path: string): string | null {
  const rows = treeRows(files.value, folded.value).map((r) => r.path);
  const at = rows.indexOf(path);
  if (at < 0) return null;
  return rows.slice(at).find((p) => !within(p, path)) ?? rows[at - 1] ?? null;
}

export function rove(path: string) {
  setRovingPath(path);
  if (focusRequest.peek()?.name === "tree" && focusRequest.peek()?.key !== path) cancel("tree");
}

export function toggle(path: string, open?: boolean) {
  const next = new Set(folded.value);
  if (open ?? next.has(path)) {
    next.delete(path);
  } else {
    next.add(path);
    if (within(currentDir.value, path)) setCurrentDir(parentOf(path));
  }
  folded.value = next;
}

export function unfold(dir: string) {
  const next = new Set(folded.value);
  for (let p = dir; p; p = parentOf(p)) next.delete(p);
  folded.value = next;
}

export const newFileDir = () => folderOrAbove(currentDir.value, files.value);
