// What an open tab does when its file changes in the store. The later action wins, and typing is an action: edits go
// only when the visitor agreed to drop them, and only the text they agreed on.

import type { BannerOf } from "#app/types.ts";

import { addBanner } from "#app/state/notices.ts";

import type { Seen } from "./documents.ts";
import { cancelSave, close, isUnchanged, ranOver, reload, seenText, tabs } from "./documents.ts";
import { decodeText } from "./file-open.ts";

const sayChanged = (path: string, by: Writer) =>
  addBanner(by === undefined ? { b: "run-changed", path } : { b: "run-changed", path, by });

export type Writer = BannerOf<"run-changed">["by"]; // undefined: a run

/** A Save pressed before the banner came is cancelled, except behind a run: that Save still writes. */
export function followStored(path: string, bytes: Uint8Array, by: Writer): void {
  if (ranOver(path, decodeText(bytes, true), { cancelsSave: by !== undefined }) === "kept") sayChanged(path, by);
}

/** False when the tab kept its text: it was edited after the visitor agreed, or the new bytes are not text. */
export function replaceStored(
  path: string,
  bytes: Uint8Array,
  seen: Seen | undefined,
  { by, notText }: { by: Writer; notText: "close" | "keep" },
): boolean {
  if (!seenText(path)) return true;

  const text = decodeText(bytes, true);
  if (isUnchanged(path, seen) && (text !== null || notText === "close")) {
    if (text === null) {
      close(path);
    } else {
      reload(path, text);
    }
    return true;
  }

  ranOver(path, text);
  cancelSave(path);

  if (tabs.value.some((t) => t.path === path && t.dirty)) sayChanged(path, by);
  return false;
}

export const isOpenUnsaved = (path: string) => tabs.value.some((t) => t.path === path && t.dirty);

export function followEmptied(path: string): void {
  ranOver(path, "");
}
