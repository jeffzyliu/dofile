// The open tabs, kept for the next visit. Every tab of the browser reads the same record, so only the one that owns the
// files writes it.

import { effect } from "@preact/signals-core";

import { extOf } from "#app/lib/files/tree.ts";

import { saved } from "#app/state/saved.ts";

import { isNoSuchFile } from "#engine/store.ts";

import { activate, activeTab, addDta, addText, tabs } from "./documents.ts";
import { decodeText } from "./file-open.ts";
import { fileTurn } from "./file-turns.ts";
import { store } from "./store.ts";

const KEY = "dofile.tabs";

interface KeptTabs {
  paths: string[];
  active: string | null;
}

const restoring = {
  done: false, // until then, that no tab is open says nothing about what to keep
  count: 0,
};

function keptTabs(): KeptTabs | null {
  try {
    const { paths, active } = JSON.parse(saved.get(KEY) ?? "null");
    return Array.isArray(paths) ? { paths: paths.filter((p) => typeof p === "string"), active } : null;
  } catch {
    return null;
  }
}

function keepTabs() {
  const now: KeptTabs = { paths: tabs.value.map((t) => t.path), active: activeTab.value };
  if (!restoring.done || store.blocked) return;
  saved.set(KEY, now.paths.length ? JSON.stringify(now) : null);
}

/**
 * Says nothing of a file that is gone or cannot be shown: the visitor did not just ask for it. False when another tab
 * took the files over meanwhile.
 */
async function openKept({ paths, active }: KeptTabs): Promise<boolean> {
  const mine = ++restoring.count;
  // after a take-over and back, what was read before it may be old
  const isCurrent = () => mine === restoring.count && !store.blocked;

  // a turn for each, so that a read the store never answers holds up no more than its own file
  for (const path of paths) {
    await fileTurn(function* (io) {
      if (!isCurrent()) return;

      if (extOf(path) === ".dta") {
        const stored = yield* io.info(path);
        if (stored && !stored.dir && isCurrent()) addDta(path);
      } else {
        const text = decodeText(yield* io.read(path), true);
        if (text !== null && isCurrent()) addText(path, text);
      }

      if (path === active && activeTab.peek() === null) activate(path);
    }).catch((e) => {
      if (!isNoSuchFile(e)) console.warn(`[dofile] reopen ${path}: ${(e as Error)?.message ?? e}`);
    });
  }

  if (!isCurrent()) return false;

  const last = tabs.peek().at(-1);
  if (last && activeTab.peek() === null) activate(last.path);
  return true;
}

export const startKeepingTabs = (): (() => void) => effect(keepTabs);

/** For a tab that has just come to own the files, at its start or by a take-over. */
export async function restoreTabs(): Promise<void> {
  if (store.blocked) return;

  const kept = keptTabs();
  if (kept && (!restoring.done || !tabs.peek().length) && !(await openKept(kept))) return;

  restoring.done = true;
  // with none back, the store may have failed: the record stays until the visitor opens a file
  if (tabs.peek().length) keepTabs();
}
