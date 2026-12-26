import { useEffect } from "preact/hooks";

import { dialog } from "#app/state/notices.ts";

import { fail } from "#app/controllers/file-ops.ts";
import type { Incoming } from "#app/controllers/file-upload.ts";
import { upload } from "#app/controllers/file-upload.ts";
import { store } from "#app/controllers/store.ts";

import type { Get } from "#app/ui/dom/element.ts";
import { useElement } from "#app/ui/dom/element.ts";

import { entriesOf, fromDrop } from "./intake.ts";

export function send(items: Promise<Incoming[]>) {
  // takes its place in the queue now, before the files are read
  upload(items).catch(fail("The upload", "The upload failed"));
}

/**
 * Drops land anywhere on the page. The listeners run in the capture phase, so CodeMirror never sees a dropped file,
 * whose text it would paste.
 */
export function useDrop<T extends HTMLElement = HTMLElement>({ get }: { get?: Get<T> } = {}) {
  const { ref, el } = useElement(get);

  useEffect(() => {
    const pane = el()?.closest<HTMLElement>(".files-pane");
    if (!pane) return;

    // A drag that began in the page is no upload, though Chromium and WebKit list "Files" for a dragged image. Its
    // dragend may never come (the element was removed), so a drop or a mouse move ends it too: no mouse events fire
    // during a drag.
    let inPage = false;

    const started = () => {
      inPage = true;
    };

    const ended = () => {
      inPage = false;
    };

    const withFiles = (e: DragEvent) => !inPage && Boolean(e.dataTransfer?.types.includes("Files"));
    let depth = 0; // dragenter and dragleave fire for each element inside

    const mark = (on: boolean) => {
      if (on) pane.dataset.drop = "";
      else delete pane.dataset.drop;
    };

    const isDropRefused = () => dialog.value !== null || store.blocked;

    const enter = (e: DragEvent) => {
      if (!withFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      depth++;
      mark(!isDropRefused());
    };

    const over = (e: DragEvent) => {
      if (!withFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = isDropRefused() ? "none" : "copy";
    };

    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) mark(false);
    };

    const drop = (e: DragEvent) => {
      if (!withFiles(e) || !e.dataTransfer) {
        ended();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      depth = 0;
      mark(false);
      if (isDropRefused()) return;

      // now: the items are gone after this handler
      send(fromDrop(entriesOf(e.dataTransfer)));
    };

    const on = [
      ["dragstart", started],
      ["dragend", ended],
      ["mousemove", ended],
      ["dragenter", enter],
      ["dragover", over],
      ["dragleave", leave],
      ["drop", drop],
    ] as [string, EventListener][];

    for (const [type, fn] of on) addEventListener(type, fn, true);
    return () => {
      for (const [type, fn] of on) removeEventListener(type, fn, true);
      mark(false);
    };
  }, []);
  return ref;
}
