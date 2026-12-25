// How an open text tab takes a new version of its file from the store. Every way of doing it goes through one of these
// two, inside the turn of the read or write it follows (turns.ts). The rule: the later action wins, and typing is an
// action. Edits go only when the visitor agreed to drop them, and only the text they agreed on (documents.ts, Seen).
import type { BannerOf } from "../types.ts";

import { addBanner } from "../state/notices.ts";

import type { Seen } from "../editor/documents.ts";
import { close, isUnchanged, ranOver, reload, seenText } from "../editor/documents.ts";

import { decodeText } from "./open.ts";

/** Who wrote the new version, for the banner's words; undefined: a run. */
export type Writer = BannerOf<"run-changed">["by"];

/** Nobody was asked: a tab with no unsaved edits shows `bytes` (undo brings its text back); one with edits, or `bytes`
 *  that are not text, keeps its text, unsaved, and the banner run-changed says so. `cancelsSave`: ranOver's. */
export function followStored(path: string, bytes: Uint8Array, by: Writer, opts?: { cancelsSave?: boolean }): void {
  if (ranOver(path, decodeText(bytes, true), opts) !== "kept") return;
  addBanner(by === undefined ? { b: "run-changed", path } : { b: "run-changed", path, by });
}

/** The visitor agreed to replace the text `seen`: the tab shows `bytes` and its edits go. `bytes` that are not text
 *  close the tab, or with `notText` "keep" are followed. Text typed since is not what was agreed on: the tab follows, as
 *  if nobody was asked. Returns false when the tab kept its text. */
export function replaceStored(
  path: string,
  bytes: Uint8Array,
  seen: Seen | undefined,
  { by, notText }: { by: Writer; notText: "close" | "keep" },
): boolean {
  if (!seenText(path)) return true; // no text tab: nothing to replace
  const text = decodeText(bytes, true);
  if (!isUnchanged(path, seen) || (text === null && notText === "keep")) {
    followStored(path, bytes, by);
    return false;
  }
  if (text === null) close(path);
  else reload(path, text);
  return true;
}
