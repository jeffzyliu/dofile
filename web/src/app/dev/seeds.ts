import type { EditorTab } from "#app/types.ts";

import { activate, activeTab, addDta, addText, close, stateOf, tabs, update } from "#app/controllers/documents.ts";

function markDirty(path: string): void {
  const st = stateOf(path);
  if (st) update(path, { changes: { from: st.doc.length, insert: " " } });
}

function showTabs(list: EditorTab[], active: string | null, lines = 1): void {
  for (const t of tabs.peek()) close(t.path);
  for (const t of list) {
    if (t.kind === "dta") {
      addDta(t.path);
    } else {
      addText(t.path, "\n".repeat(Math.max(0, lines - 1)));
      if (t.dirty) markDirty(t.path);
    }
  }
  if (active !== null) activate(active);
}

function selectLines(lines: [number, number] | null): void {
  const path = activeTab.peek();
  const st = path ? stateOf(path) : undefined;
  if (!path || !st) return;
  update(path, {
    selection: lines ? { anchor: st.doc.line(lines[0]).from, head: st.doc.line(lines[1]).to } : { anchor: 0 },
  });
}

export const documentSeeds = { markDirty, showTabs, selectLines, activate };
