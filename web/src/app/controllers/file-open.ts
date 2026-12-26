import { baseName, extOf } from "#app/lib/files/tree.ts";

import { isPhone, showOutputTab, showPhone } from "#app/state/layout.ts";
import { addBanner, banners, dismiss, say, showToast } from "#app/state/notices.ts";
import { showFullSize } from "#app/state/run.ts";

import { isNoSuchFile } from "#engine/store.ts";

import { activate, addDta, addText, tabs } from "./documents.ts";
import { fileTurn } from "./file-turns.ts";
import { addFileGraph } from "./graphs.ts";

function show(path: string) {
  activate(path);
  if (isPhone.value) showPhone("editor");
}

/** Null when the bytes are not UTF-8: saving such a file from the editor would damage it. */
export function decodeText(bytes: Uint8Array, keepBom = false): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: keepBom }).decode(bytes);
  } catch {
    return null;
  }
}

export function toBase64(bytes: Uint8Array): string {
  // in chunks: a big image has too many bytes for the arguments of one call
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function openFile(path: string): Promise<void> {
  if (tabs.value.some((t) => t.path === path)) return show(path);

  const ext = extOf(path);
  if (ext === ".dta") {
    addDta(path);
    return show(path);
  }

  return fileTurn(function* (io) {
    let bytes: Uint8Array;
    try {
      bytes = yield* io.read(path);
    } catch (e) {
      console.warn(`[dofile] open ${path}: ${(e as Error)?.message ?? e}`);
      showToast(`Couldn't open ${baseName(path)}${isNoSuchFile(e) ? ": the file is gone." : ". Try again."}`, "error");
      return;
    }

    if (ext === ".png") {
      addFileGraph(path, toBase64(bytes));
      if (isPhone.value) {
        showFullSize();
      } else {
        showOutputTab("graph");
      }
      return;
    }

    const text = decodeText(bytes, true);
    noteNotText(path, text);
    if (text === null) return;

    if (tabs.value.some((t) => t.path === path)) return show(path);
    addText(path, text);
    show(path);
  }).catch((e) => {
    if (e?.name !== "TurnTimeout") throw e;
    console.warn(`[dofile] open ${path}: ${e.message}`);
    showToast(`Couldn't open ${baseName(path)}. Try again.`, "error");
  });
}

export function noteNotText(path: string, text: string | null): void {
  for (const b of banners.value) if (b.b === "not-text") dismiss(b);
  if (text === null) {
    addBanner({ b: "not-text", path });
    // the banner has no role, so a screen reader is told here
    say(`${baseName(path)} can't be opened in the editor`);
  }
}
