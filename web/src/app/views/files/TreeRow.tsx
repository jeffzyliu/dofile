import { useLayoutEffect } from "preact/hooks";

import { formatSize } from "#app/lib/files/bytes.ts";
import type { Row } from "#app/lib/files/tree.ts";
import { parentOf } from "#app/lib/files/tree.ts";
import { isComposingKey } from "#app/lib/input/composing.ts";

import { fresh } from "#app/state/files.ts";
import { isPhone } from "#app/state/layout.ts";
import { openDialog } from "#app/state/notices.ts";

import { activeTab, tabs } from "#app/controllers/documents.ts";
import { openFile } from "#app/controllers/file-open.ts";
import { downloadEntry } from "#app/controllers/file-ops.ts";
import type { Renaming } from "#app/controllers/file-rename.ts";
import {
  clearProblem,
  endRename,
  leaveField,
  renaming,
  startDraft,
  startRename,
} from "#app/controllers/file-rename.ts";
import { currentDir, focusRow, rove, setCurrentDir, toggle } from "#app/controllers/file-tree.ts";

import { Icon, isMac } from "#app/ui/controls/Icon.tsx";
import type { MenuItem } from "#app/ui/controls/Menu.tsx";
import { closeMenu, openMenu, openMenuState } from "#app/ui/controls/Menu.tsx";
import { UnsavedDot } from "#app/ui/controls/UnsavedDot.tsx";
import { useFocusOnMount, useFocusTarget } from "#app/ui/focus/hooks.ts";
import { letterKey, roveKey } from "#app/ui/focus/keys.ts";

import { isDeleteKey } from "./keys.ts";

const askDelete = (path: string) => {
  openDialog({ d: "delete", paths: [path] });
};

function rowItems(row: Row): MenuItem[] {
  const rename = { label: "Rename", hint: "F2", hintIsKey: true, onSelect: () => startRename(row.path) };
  const remove: MenuItem = { label: "Delete…", danger: true, onSelect: () => askDelete(row.path) };

  const download = (label: string): MenuItem => ({
    label,
    onSelect: () => {
      void downloadEntry(row.path);
    },
  });

  if (row.dir) {
    return [
      { label: "New file here", onSelect: () => startDraft("file", row.path) },
      { label: "New folder", onSelect: () => startDraft("folder", row.path) },
      "rule",
      rename,
      download("Download (.zip)"),
      "rule",
      remove,
    ];
  }

  return [
    {
      label: "Open",
      onSelect: () => {
        void openFile(row.path);
      },
    },
    rename,
    download("Download"),
    "rule",
    remove,
  ];
}

const menuLabel = (row: Row) => `Actions for ${row.path}${row.dir ? "/" : ""}`;

function RenameField({ field, row }: { field: Renaming; row: Row }) {
  const input = useFocusOnMount<HTMLInputElement>();

  useLayoutEffect(() => {
    const dot = row.dir ? -1 : row.name.lastIndexOf(".");

    input.current?.setSelectionRange(0, dot > 0 ? dot : row.name.length);
  }, []);

  return (
    <>
      <input
        class="rename-field"
        aria-label={`New name for ${row.name}`}
        aria-invalid={field.problem ? "true" : undefined}
        aria-describedby={field.problem ? "rename-problem" : undefined}
        defaultValue={row.name}
        spellcheck={false}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        ref={input}
        onInput={() => clearProblem(field)}
        onKeyDown={(e) => {
          if (isComposingKey(e)) return;

          if (e.key === "Enter") {
            e.preventDefault();
            void endRename(e.currentTarget.value);
          } else if (e.key === "Escape") {
            e.preventDefault(); // the Files pane folds the list on an Esc nobody used
            void endRename(null);
          }
        }}
        onBlur={(e) => leaveField(field, e.currentTarget.value)}
      />
      {field.problem && (
        <span class="rename-problem" id="rename-problem">
          {field.problem}
        </span>
      )}
    </>
  );
}

export function TreeRow({
  row,
  tabbable,
  current,
  rows,
}: {
  row: Row;
  tabbable: boolean;
  current: boolean;
  rows: Row[];
}) {
  const tab = tabs.value.find((t) => t.path === row.path);
  const open = !row.dir && activeTab.value === row.path;
  const field = renaming.value?.path === row.path ? renaming.value : null;

  // with its rename field open the row is no target: the field has the focus
  const li = useFocusTarget<HTMLLIElement>("tree", { key: row.path, get: (own) => (field ? null : own) });
  useFocusTarget("tree", { get: () => (tabbable && !field ? li.current : null) });

  const showMenu = (
    el: HTMLElement,
    point?: { x: number; y: number },
    anchor: HTMLElement | null = point ? null : el,
  ) => openMenu({ label: menuLabel(row), items: () => rowItems(row), anchor, point, restore: el });

  const toggleMenuAtMore = (e: MouseEvent) => {
    e.stopPropagation();
    const more = e.currentTarget as HTMLElement;
    if (openMenuState.value?.anchor === more) {
      closeMenu();
    } else {
      showMenu(more.closest("li") as HTMLElement, undefined, more);
    }
  };

  const activate = () => {
    if (row.dir) {
      setCurrentDir(row.path);
      toggle(row.path, true);
    } else {
      void openFile(row.path);
      setCurrentDir(parentOf(row.path));
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return; // typed in the rename field
    if (isDeleteKey(e, { mac: isMac })) {
      e.preventDefault();
      return askDelete(row.path);
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;

    const i = rows.indexOf(row);

    const go = (j: number) => {
      e.preventDefault();
      const to = rows[j];
      if (to) focusRow(to.path);
    };

    const next =
      roveKey(e, i, rows.length, { axis: "y", wrap: false }) ??
      letterKey(
        e,
        i,
        rows.map((r) => r.name),
      );
    if (next !== null) return go(next);

    switch (e.key) {
      case "ArrowRight":
        e.preventDefault();
        if (row.dir && !row.expanded) {
          toggle(row.path, true);
        } else if (row.dir && rows[i + 1]?.depth > row.depth) {
          go(i + 1);
        }
        return;
      case "ArrowLeft": {
        e.preventDefault();
        if (row.dir && row.expanded) return toggle(row.path, false);
        const parent = parentOf(row.path);
        if (parent) focusRow(parent);
        return;
      }
      case "Enter":
      case " ":
        e.preventDefault();
        return activate();
      case "F2":
        e.preventDefault();
        return startRename(row.path);
      case "ContextMenu":
        e.preventDefault();
        return showMenu(e.currentTarget as HTMLElement);
      case "F10":
        if (e.shiftKey) {
          e.preventDefault();
          showMenu(e.currentTarget as HTMLElement);
        }
        return;
    }
  };

  const cls = [row.dir && "folder", open && "open", current && "current", field && "renaming"]
    .filter(Boolean)
    .join(" ");
  return (
    <li
      ref={li}
      role="treeitem"
      class={cls || undefined}
      style={row.depth ? { "--d": row.depth } : undefined}
      title={field ? undefined : row.path}
      aria-level={row.depth + 1}
      aria-setsize={row.siblingCount}
      aria-posinset={row.position}
      aria-expanded={row.isEmpty ? undefined : row.expanded}
      aria-selected={row.dir ? undefined : open}
      aria-current={current ? "true" : undefined}
      aria-haspopup="menu"
      tabIndex={tabbable ? 0 : -1}
      onFocus={(e) => {
        if (e.target === e.currentTarget) rove(row.path);
      }}
      onClick={(e) => {
        if (field || (e.target as HTMLElement).closest(".rename-field")) return;
        rove(row.path);
        // a second tap leaves the folder for the top one; the second click of a double-click means "open it"
        if (row.dir && currentDir.value === row.path) {
          if (e.detail < 2) setCurrentDir("");
        } else {
          activate();
        }
      }}
      onContextMenu={(e) => {
        if (field) return;
        e.preventDefault();
        const el = e.currentTarget as HTMLElement;
        // a context menu from the keyboard has no pointer position: it goes under the row
        showMenu(el, e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : undefined);
      }}
      onKeyDown={onKeyDown}
    >
      {row.dir && (
        // aria-hidden: a button inside a treeitem would be nested, and the keys do its job
        <span
          class="caret"
          aria-hidden="true"
          onClick={(e) => {
            e.stopPropagation();
            toggle(row.path);
          }}
        >
          <Icon name={row.expanded ? "down" : "right"} />
        </span>
      )}
      {field ? (
        <RenameField key={field.id} field={field} row={row} />
      ) : (
        <>
          <span class="name">
            {row.name}
            {row.dir && "/"}
          </span>
          {tab?.dirty && <UnsavedDot />}
          {!row.dir && fresh.value.has(row.path) && <span class="badge">new</span>}
          {!row.dir && <span class="size">{formatSize(row.size)}</span>}
          {isPhone.value ? (
            // a phone's screen reader has no other way to the menu
            <button
              type="button"
              class="row-more"
              aria-label={menuLabel(row)}
              aria-haspopup="menu"
              tabIndex={-1}
              onClick={toggleMenuAtMore}
            >
              <Icon name="more" />
            </button>
          ) : (
            <span class="row-more" aria-hidden="true" onClick={toggleMenuAtMore}>
              <Icon name="more" />
            </span>
          )}
        </>
      )}
    </li>
  );
}
