// The file list between 700 and 1199 px, where it folds away behind the Files button.

import { signal } from "@preact/signals-core";

import { isComposingKey } from "#app/lib/input/composing.ts";

import { focusNow, shownElement } from "#app/state/focus-targets.ts";

import { focusTree } from "./file-tree.ts";

export const filesOpen = signal(false);

export function foldFiles(open: boolean) {
  filesOpen.value = open;
  if (!open) {
    focusNow("files-toggle");
  } else {
    focusTree(true);
  }
}

export function onFilesKey(
  e: Pick<KeyboardEvent, "key" | "defaultPrevented" | "preventDefault" | "isComposing" | "keyCode">,
) {
  if (isComposingKey(e)) return;

  // the Files button is drawn only where the list folds; elsewhere Esc is not ours
  if (e.key !== "Escape" || e.defaultPrevented || !filesOpen.value || !shownElement("files-toggle")) return;
  e.preventDefault();
  foldFiles(false);
}
