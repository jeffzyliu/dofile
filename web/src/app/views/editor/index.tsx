// The Editor pane: the open files' tabs, the bars over a table or a log, and the editor.
import type { ComponentChildren, VNode } from "preact";

import { Pane } from "#app/ui/controls/Pane.tsx";

import { Editor } from "./Editor.tsx";
import { EditorTabs } from "./EditorTabs.tsx";
import { FileBar } from "./FileBar.tsx";
import { FilesToggle } from "./FilesToggle.tsx";

/** `instead`: what a tab that is not text shows in the editor's place; the editor stays mounted, hidden. */
export function EditorPane({ banners, instead }: { banners: ComponentChildren; instead: VNode | null }) {
  return (
    <Pane view="editor" class="editor-pane" label="Editor">
      <div class="pane-head">
        <FilesToggle />
        <EditorTabs />
        <span class="spacer" />
      </div>
      {banners}
      <div class="pane-body">
        <FileBar />
        <div class="editor-slot" hidden={instead !== null}>
          <Editor />
        </div>
        {instead}
      </div>
    </Pane>
  );
}
