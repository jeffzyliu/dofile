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

  // a draft is a row before anything is written; a real file at its path hides it
  const rows = treeRows(
    draft ? [{ path: draft.path, dir: draft.draft === "folder", size: 0, mtime: 0 }, ...files.value] : files.value,
    folded.value,
  );

  const paths = rows.map((r) => r.path);

  const here = newFileDir();
  const tabbable =
    [rovingPath.value, activeTab.value].find((p) => p !== null && paths.includes(p)) ?? rows[0]?.path ?? null;

  const picked = (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const list = [...(input.files ?? [])];
    input.value = "";
    if (list.length) send(fromFileList(list));
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: a click on the empty space makes the top folder current, as Left on a top-level folder does (the pickers' hidden inputs send clicks here too)
    <div
      class="files-body"
      ref={ref}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest('[role="treeitem"], button, input')) currentDir.value = "";
      }}
    >
      {rows.length > 0 && (
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: a tree's rows are list items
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
          el?.setAttribute("webkitdirectory", "");
        }}
        onChange={picked}
      />
    </div>
  );
}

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
