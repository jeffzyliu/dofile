// The bars over an open .csv, .tsv or .log in the editor (docs/design/SPEC.md, section 3.11). Draws nothing for other
// files (a .dta tab's bars are views/dta/index.tsx's).
import { useEffect, useState } from "preact/hooks";

import { baseName, extOf, rowCountText } from "#app/lib/files/tree.ts";
import { fileCommand } from "#stata/quote.ts";

import { files, fresh } from "#app/state/files.ts";

import { activeTab, tabs } from "#app/controllers/documents.ts";
import { decodeText } from "#app/controllers/file-open.ts";
import { downloadEntry } from "#app/controllers/file-ops.ts";
import { runCommand } from "#app/controllers/run.ts";
import { store } from "#app/controllers/store.ts";

import { CommandBar } from "#app/ui/controls/CommandBar.tsx";
import { Icon } from "#app/ui/controls/Icon.tsx";

const TABLE = new Set([".csv", ".tsv"]);

/** The row count of a table file, read again when the store's copy changes (its size or time in `files`). */
function useRows(path: string | null) {
  const info = files.value.find((f) => f.path === path);
  const [rows, setRows] = useState<string | null>(null);
  useEffect(() => {
    setRows(null);
    if (!path || !info) return;
    let live = true;
    store.read(path).then(
      (bytes) => {
        const text = decodeText(bytes);
        if (live) setRows(text === null ? null : rowCountText(text));
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [path, info?.size, info?.mtime]);
  return rows;
}

export function FileBar() {
  const tab = tabs.value.find((t) => t.path === activeTab.value && t.kind === "text");
  const ext = tab ? extOf(tab.path) : "";
  const isTable = TABLE.has(ext);
  const rows = useRows(isTable && tab ? tab.path : null);
  if (!tab || !(isTable || ext === ".log")) return null;
  const path = tab.path;
  if (!isTable)
    return (
      <div class="filebar">
        <span class="what">
          <b>{path}</b>
          {fresh.value.has(path) && " · written by the last run"}
        </span>
        <span class="spacer" />
        <button
          type="button"
          class="head-link"
          onClick={() => {
            void downloadEntry(path);
          }}
        >
          Download
        </button>
      </div>
    );
  const made = fileCommand("import delimited", path);
  return (
    <>
      <div class="filebar">
        <Icon name="file" />
        <span class="what">
          <b>{path}</b>
          {rows && ` · ${rows}`}
        </span>
      </div>
      <CommandBar
        made={made}
        row="filebar"
        code="command"
        button="btn"
        verb="Import"
        copyLabel="Copy the import command"
        what={`import ${baseName(path)}`}
        run={runCommand}
      />
    </>
  );
}
