// What Run, Run selection, Ctrl/Cmd+Enter and "Go to line" do, on the open tabs: no view needs to be mounted.

import { signal } from "@preact/signals-core";

import type { RunHead } from "#app/types.ts";

import { wholeLines } from "#app/lib/editor/codemirror.ts";
import { refusedRunWords } from "#app/lib/run/words.ts";

import { engine } from "#app/state/engine.ts";
import { showToast } from "#app/state/notices.ts";

import { activeTab, selection, stateOf } from "./documents.ts";
import { openFile } from "./file-open.ts";
import { requestRun } from "./run.ts";
import { activeRunRefusal } from "./runnable.ts";
import { startEngine } from "./start.ts";

type Sent = { code: string; head: RunHead };

function wholeFile(path: string | null): Sent | null {
  const state = path === null ? undefined : stateOf(path);
  if (path === null || !state) {
    showToast("No file is open to run", "error");
    return null;
  }
  return { code: state.doc.toString(), head: { kind: "file", path, fresh_locals: true } };
}

function selectedLines(): Sent | null {
  const path = activeTab.value;
  const state = path === null ? undefined : stateOf(path);
  const lines = state ? wholeLines(state) : null;
  if (path === null || !state || !lines) return null;
  const code = state.doc.sliceString(state.doc.line(lines[0]).from, state.doc.line(lines[1]).to);
  return { code, head: { kind: "selection", path, lines, fresh_locals: false } };
}

const wasRefused = (sent: Sent | null) => sent !== null && requestRun(sent.code, sent.head).how === "refused";

function sayRefused() {
  const words = refusedRunWords(engine.value.s);
  if (words) showToast(words, "error");
}

/** The Editor takes it once the file's text is shown. */
export const editorAsked = signal<{ path: string; line: number } | null>(null);

export function runFile(path: string | null = activeTab.value) {
  wasRefused(wholeFile(path));
}

export function runSelection() {
  wasRefused(selectedLines());
}

/** Ctrl/Cmd+Enter: no disabled button shows that Run is off, so a toast says why. */
export function runByKey() {
  const offer = startEngine();
  if (offer !== null) {
    if (offer === "off") sayRefused();
    return;
  }

  if (activeRunRefusal.value) {
    showToast(activeRunRefusal.value, "error");
    return;
  }

  if (wasRefused(selection.value ? selectedLines() : wholeFile(activeTab.value))) sayRefused();
}

/** `line` is 1-based. */
export async function goToLine(line: number, path: string | null = activeTab.value): Promise<void> {
  if (path === null) return;
  await openFile(path);
  editorAsked.value = { path, line };
}
