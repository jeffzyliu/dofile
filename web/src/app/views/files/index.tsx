// The Files pane (docs/design/SPEC.md, section 3.1): the tree and the dropzone. Files change through the store
// (file-ops.ts, file-upload.ts), never the worker.
import type { ComponentChildren } from "preact";

import { treeRows } from "#app/lib/files/tree.ts";

import { files, hasFiles } from "#app/state/files.ts";

import { activeTab } from "#app/controllers/documents.ts";
import { onFilesKey } from "#app/controllers/file-fold.ts";
import { pickUpload, setPicker } from "#app/controllers/file-picker.ts";
import { renaming, startDraft } from "#app/controllers/file-rename.ts";
import { currentDir, folded, newFileDir, rovingPath } from "#app/controllers/file-tree.ts";
import { downloadAll } from "#app/controllers/files.ts";

import { Pane } from "#app/ui/controls/Pane.tsx";

import { send, useDrop } from "./drop.ts";
import { fromFileList } from "./intake.ts";
import { TreeRow } from "./TreeRow.tsx";

function FilesBody() {
  const ref = useDrop<HTMLDivElement>();
  const draft = renaming.value?.draft ? renaming.value : null;
  // a draft is a row of its own before anything is written; a real file at its path hides it (treeRows keeps the last)
  const rows = treeRows(
    draft ? [{ path: draft.path, dir: draft.draft === "folder", size: 0, mtime: 0 }, ...files.value] : files.value,
    folded.value,
  );
  const paths = rows.map((r) => r.path);
  const here = newFileDir(); // the current folder, as the "+" takes it: one that has gone is its nearest folder above
  const tabbable =
    [rovingPath.value, activeTab.value].find((p) => p !== null && paths.includes(p)) ?? rows[0]?.path ?? null;
  const picked = (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const list = [...(input.files ?? [])];
    input.value = "";
    if (list.length) send(fromFileList(list));
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: a tap on the empty space (not the pickers' hidden inputs, whose synthetic click bubbles here) makes the top the current folder; the keyboard has no such stop (Left on a top-level folder does it)
    <div
      class="files-body"
      ref={ref}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('[role="treeitem"], button, input')) currentDir.value = "";
      }}
    >
      {rows.length > 0 && (
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: the tree's rows are a list's items, as ui.css draws them (.files li)
        <ul class="files" role="tree" aria-label="Files">
          {rows.map((row) => (
            <TreeRow
              key={row.path}
              row={row}
              rows={rows}
              tabbable={row.path === tabbable}
              current={row.dir && row.path === here}
            />
          ))}
        </ul>
      )}
      <div class="dropzone">
        Drop files or folders
        <br />
        <button type="button" class="files-link" onClick={() => pickUpload("files")}>
          Upload
        </button>
        {" · "}
        <button type="button" class="files-link" onClick={() => startDraft("file", newFileDir())}>
          New .do file
        </button>
      </div>
      <div class="files-foot">
        <button
          type="button"
          class="files-link"
          disabled={!hasFiles.value}
          onClick={() => {
            void downloadAll();
          }}
        >
          Download all (.zip)
        </button>
      </div>
      <input
        type="file"
        multiple
        hidden
        data-upload="files"
        tabIndex={-1}
        ref={(el) => {
          setPicker("files", el);
        }}
        onChange={picked}
      />
      <input
        type="file"
        hidden
        data-upload="folder"
        tabIndex={-1}
        ref={(el) => {
          setPicker("folder", el);
          el?.setAttribute("webkitdirectory", ""); // a folder, its paths kept (webkitRelativePath)
        }}
        onChange={picked}
      />
    </div>
  );
}

/** The Files pane: its head (`actions` at the right end), its `banners`, the tree and the dropzone. */
export function FilesPane({ actions, banners }: { actions: ComponentChildren; banners: ComponentChildren }) {
  return (
    <Pane view="files" class="files-pane" label="Files" id="files-pane" tabIndex={-1} onKeyDown={onFilesKey}>
      <div class="pane-head">
        <span class="pane-title">Files</span>
        <span class="spacer" />
        {actions}
      </div>
      {banners}
      <div class="pane-body">
        <FilesBody />
      </div>
    </Pane>
  );
}
