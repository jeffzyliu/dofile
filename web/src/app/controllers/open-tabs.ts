// The open tabs, kept for the next visit. Every tab of the browser reads the same record, so only the one that owns the
// files writes it.

import { batch, effect } from "@preact/signals-core";

import { extOf } from "#app/lib/files/tree.ts";

import { saved } from "#app/state/saved.ts";

import { activate, activeTab, addDta, addText, tabs } from "./documents.ts";
import { decodeText } from "./file-open.ts";
import { fileTurn } from "./file-turns.ts";
import { store } from "./store.ts";

const KEY = "dofile.tabs";

interface KeptTabs {
  paths: string[];
  active: string | null;
}

let restored = false; // until then, that no tab is open says nothing about what to keep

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
  if (!restored || store.blocked) return;
  saved.set(KEY, now.paths.length ? JSON.stringify(now) : null);
}

/** Says nothing of a file that is gone or cannot be shown: the visitor did not just ask for it. */
async function openKept({ paths, active }: KeptTabs) {
  await fileTurn(function* (io) {
    const stored = new Set((yield* io.list()).filter((f) => !f.dir).map((f) => f.path));
    const adds: (() => void)[] = [];

    for (const path of paths.filter((p) => stored.has(p))) {
      if (extOf(path) === ".dta") {
        adds.push(() => addDta(path));
        continue;
      }

      try {
        const text = decodeText(yield* io.read(path), true);
        if (text !== null) adds.push(() => addText(path, text));
      } catch (e) {
        console.warn(`[dofile] reopen ${path}: ${(e as Error)?.message ?? e}`);
      }
    }

    batch(() => {
      for (const add of adds) add();
      if (activeTab.peek() !== null) return; // the visitor has opened a file meanwhile

      const shown = tabs.peek().find((t) => t.path === active) ?? tabs.peek().at(-1);
      if (shown) activate(shown.path);
    });
  });
}

export const startKeepingTabs = (): (() => void) => effect(keepTabs);

/** For a tab that has just come to own the files, at its start or by a take-over. */
export async function restoreTabs(): Promise<void> {
  if (store.blocked) return;

  const kept = keptTabs();
  if (kept && (!restored || !tabs.peek().length)) {
    try {
      await openKept(kept);
    } catch (e) {
      console.warn(`[dofile] reopen the tabs: ${(e as Error)?.message ?? e}`);
      return; // the record stays as it is, for the next visit
    }
  }

  restored = true;
  keepTabs();
}
