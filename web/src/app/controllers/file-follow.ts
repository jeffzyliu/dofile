// How an open text tab takes a new version of its file from the store. Every way of doing it goes through this module,
// inside the turn of the read or write it follows (file-turns.ts). The rule: the later action wins, and typing is an action.
// Edits go only when the visitor agreed to drop them, and only the text they agreed on (documents.ts, Seen).
import type { BannerOf } from "#app/types.ts";

import { addBanner } from "#app/state/notices.ts";

import type { Seen } from "./documents.ts";
import { cancelSave, close, isUnchanged, ranOver, reload, seenText, tabs } from "./documents.ts";
import { decodeText } from "./file-open.ts";

const sayChanged = (path: string, by: Writer) =>
  addBanner(by === undefined ? { b: "run-changed", path } : { b: "run-changed", path, by });

/** Who wrote the new version, for the banner's words; undefined: a run. */
export type Writer = BannerOf<"run-changed">["by"];

/** Nobody was asked: a tab with no unsaved edits shows `bytes` (undo brings its text back); one with edits, or `bytes`
 *  that are not text, keeps its text, unsaved, and the banner run-changed says so. A Save that waits for its turn then
 *  writes nothing, as it was pressed before the banner; one waiting behind a run still writes (SPEC, the Save rule). */
export function followStored(path: string, bytes: Uint8Array, by: Writer): void {
  if (ranOver(path, decodeText(bytes, true), { cancelsSave: by !== undefined }) === "kept") sayChanged(path, by);
}

/** The visitor agreed to replace the text `seen`: the tab shows `bytes` and its edits go. `bytes` that are not text
 *  close the tab, or with `notText` "keep" leave its text. Text typed since is not what was agreed on: it stays,
 *  unsaved, with the banner run-changed. A Save that waits for its turn writes nothing, whichever way it goes. Returns
 *  false when the tab kept its text. */
export function replaceStored(
  path: string,
  bytes: Uint8Array,
  seen: Seen | undefined,
  { by, notText }: { by: Writer; notText: "close" | "keep" },
): boolean {
  if (!seenText(path)) return true; // no text tab: nothing to replace

  const text = decodeText(bytes, true);
  if (isUnchanged(path, seen) && (text !== null || notText === "close")) {
    if (text === null) close(path);
    else reload(path, text);
    return true;
  }

  ranOver(path, text);
  cancelSave(path);

  // also when the store has the text it had before: the replacement the visitor asked for did not happen
  if (tabs.value.some((t) => t.path === path && t.dirty)) sayChanged(path, by);
  return false;
}

/** The file is open in a tab with unsaved edits. */
export const isOpenUnsaved = (path: string) => tabs.value.some((t) => t.path === path && t.dirty);

/** An empty file was made at `path`, whose own file is gone: a tab still open there with no edits is empty now (undo
 *  brings its text back); text typed meanwhile stays, unsaved. */
export function followEmptied(path: string): void {
  ranOver(path, "");
}
