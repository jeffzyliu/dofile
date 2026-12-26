import { computed, signal } from "@preact/signals-core";

import { within } from "#app/lib/files/paths.ts";
import { folderOrAbove, parentOf } from "#app/lib/files/tree.ts";

import { files } from "#app/state/files.ts";
import type { From } from "#app/state/focus-targets.ts";
import { ask, cancel, focusRequest, fromAnywhere, fromNothing, shownElement } from "#app/state/focus-targets.ts";

/** Only while the focus is in the tree, or on nothing, as after a rename field goes. */
const fromTree: From = (at) => fromNothing(at) || !!at?.closest('[role="tree"]');

export const folded = signal<ReadonlySet<string>>(new Set());
export const rovingPath = signal<string | null>(null); // the one row that Tab reaches
export const currentDir = signal(""); // where a new file goes; "" is the top
// for the tests
export const focusWanted = computed<{ path: string | null; anywhere?: boolean } | null>(() => {
  const request = focusRequest.value;
  if (request?.name !== "tree") return null;
  return request.key !== undefined ? { path: request.key } : { path: null, anywhere: request.from === fromAnywhere };
});

export const treeShown = () => !!shownElement("tree")?.closest('[role="tree"]');

export function focusRow(path: string) {
  rovingPath.value = path;
  ask("tree", { key: path, from: fromTree });
}

export function focusTree(anywhere = false) {
  ask("tree", { from: anywhere ? fromAnywhere : fromTree });
}

export function rove(path: string) {
  rovingPath.value = path;
  if (focusRequest.peek()?.name === "tree" && focusRequest.peek()?.key !== path) cancel("tree");
}

export function toggle(path: string, open?: boolean) {
  const next = new Set(folded.value);
  if (open ?? next.has(path)) next.delete(path);
  else {
    next.add(path);
    if (within(currentDir.value, path)) currentDir.value = parentOf(path);
  }
  folded.value = next;
}

export function unfold(dir: string) {
  const next = new Set(folded.value);
  for (let p = dir; p; p = parentOf(p)) next.delete(p);
  folded.value = next;
}

/** The current folder may have been deleted: then the nearest one above it. */
export const newFileDir = () => folderOrAbove(currentDir.value, files.value);
