// The open tabs and their text, with no DOM: the Editor attaches its view when it mounts.

import type { Extension, StateEffect, Text, TransactionSpec } from "@codemirror/state";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, highlightActiveLineGutter, lineNumbers } from "@codemirror/view";
import type { ReadonlySignal, Signal } from "@preact/signals-core";
import { batch, computed, effect, signal, untracked } from "@preact/signals-core";
import { minimalSetup } from "codemirror";

import type { EditorTab, RunHead } from "#app/types.ts";

import {
  languageOf,
  leaveFileDrops,
  lineMarksField,
  selectedLines,
  setErrorLine,
  setRunLines,
  wholeLines,
} from "#app/lib/editor/codemirror.ts";
import type { MarkChange } from "#app/lib/editor/error-mark.ts";
import { onLastRun, onRunStart } from "#app/lib/editor/error-mark.ts";
import type { FileForm } from "#app/lib/editor/ran-over.ts";
import { editorText, fileText, followVersion, formOf, savedForm } from "#app/lib/editor/ran-over.ts";
import { runOn } from "#app/lib/engine/predicates.ts";
import { movedPath, within } from "#app/lib/files/paths.ts";
import { baseName } from "#app/lib/files/tree.ts";

import { engine } from "#app/state/engine.ts";
import { wrap } from "#app/state/layout.ts";
import { addBanner, banners, dismiss, openDialog, say, showToast } from "#app/state/notices.ts";
import { lastRun } from "#app/state/run.ts";

import { isConflict } from "#engine/store.ts";

import { fileTurn } from "./file-turns.ts";

interface TextPart {
  kind: "text";
  state: Signal<EditorState>;
  saved: Signal<string | null>; // null: the store's version is not text
  form: FileForm;
  dirty: ReadonlySignal<boolean>;
}
interface DtaPart {
  kind: "dta";
}
interface Doc {
  path: Signal<string>;
  // a reload or a retype replaces it whole, so code compares parts by identity
  content: Signal<TextPart | DtaPart>;
  scroll: StateEffect<unknown> | null; // null: the top
  marked: RunHead | null;
  // its file is gone, and a rename that took too long may still put another there: Save must not write over that one
  mayGetFile: boolean;
}

const records = signal<Doc[]>([]);
const active = signal<Doc | null>(null);

const shownDoc = computed(() => {
  const d = active.value;
  return d && d.content.value.kind === "text" ? d : null;
});

function linesOfShown() {
  let last: [number, number] | null = null;
  return computed(() => {
    const part = shownDoc.value?.content.value as TextPart | undefined;
    const lines = part ? wholeLines(part.state.value) : null;
    // the same lines keep the same array, so a keystroke that moves no line boundary wakes nobody
    if (!(lines && last && lines[0] === last[0] && lines[1] === last[1])) last = lines;
    return last;
  });
}

// ---- the state of a text document ----

const language = new Compartment();
const wrapping = new Compartment();
const viewing = new Compartment();
const wrapExt = () => (wrap.value ? EditorView.lineWrapping : []);
const languageExtensions = (path: string): Extension => [
  languageOf(path),
  EditorView.contentAttributes.of({ "data-editor": "", "aria-label": `Editor: ${baseName(path)}` }),
];

type Attached = { surface: EditorSurface; part: TextPart | null; doc: Doc | null };
let attached: Attached | null = null;

function stateFor(path: string, text: string) {
  return EditorState.create({
    doc: text,
    extensions: [
      // first, so that its keys (Ctrl/Cmd+Enter) go before minimalSetup's
      viewing.of(attached?.surface.extensions ?? []),
      minimalSetup,
      lineNumbers(),
      highlightActiveLineGutter(),
      lineMarksField,
      selectedLines,
      leaveFileDrops,
      language.of(languageExtensions(path)),
      wrapping.of(untracked(wrapExt)),
    ],
  });
}

function textPart(path: string, file: string, state?: EditorState): TextPart {
  const text = editorText(file);
  const st = signal(state ?? stateFor(path, text));
  const saved = signal<string | null>(text);

  // a cursor move changes the state too, and must not compare the whole text
  let doc: unknown = null;
  let was: string | null = null;
  let differs = false;
  const dirty = computed(() => {
    const now = st.value.doc;
    const want = saved.value;
    if (now !== doc || want !== was) differs = want === null || now.toString() !== want;
    doc = now;
    was = want;
    return differs;
  });
  return { kind: "text", state: st, saved, form: formOf(file), dirty };
}

const find = (path: string) => records.peek().find((d) => d.path.peek() === path);
const textOfDoc = (d: Doc | undefined) => {
  const c = d?.content.peek();
  return c?.kind === "text" ? c : undefined;
};
const isOpen = (d: Doc) => records.peek().includes(d);

function updatePart(part: TextPart, spec: TransactionSpec) {
  if (attached?.part === part) {
    attached.surface.dispatch(spec);
  } else {
    part.state.value = part.state.peek().update(spec).state;
  }
}

function clearRunLines(but: RunHead | null) {
  for (const d of records.peek()) {
    if (!d.marked || d.marked === but) continue;
    d.marked = null;
    const part = textOfDoc(d);
    if (part) updatePart(part, { effects: setRunLines.of(null) });
  }
}
// These follow one signal each, and read the rest untracked. Following the shown tab as well would put the error back
// on the run's line number at each tab switch, not where its text has moved since.
function followRuns() {
  const st = engine.value;
  untracked(() => {
    const run = runOn(st) ? st.run : null;
    clearRunLines(run);
    if (!run || records.peek().some((d) => d.marked)) return;

    markErrors(onRunStart(run));
    const d = run.kind === "selection" && run.path && run.lines ? find(run.path) : undefined;
    const part = textOfDoc(d);
    if (d && part && run.lines) {
      d.marked = run;
      updatePart(part, { effects: setRunLines.of(run.lines) });
    }
  });
}
function followErrors() {
  const r = lastRun.value;
  untracked(() => markErrors(onLastRun(r)));
}
function markErrors({ clear, set }: MarkChange) {
  for (const d of records.peek()) {
    const part = textOfDoc(d);
    if (part && (clear === "all" || clear === d.path.peek())) updatePart(part, { effects: setErrorLine.of(null) });
  }
  const part = set ? textOfDoc(find(set.path)) : undefined;
  if (set && part && set.line <= part.state.peek().doc.lines) updatePart(part, { effects: setErrorLine.of(set.line) });
}
function followWrap() {
  const ext = wrapExt();
  untracked(() => {
    for (const d of records.peek()) {
      const part = textOfDoc(d);
      if (part) updatePart(part, { effects: wrapping.reconfigure(ext) });
    }
  });
}

interface EditorSurface {
  extensions: Extension;
  show(state: EditorState | null, scroll: StateEffect<unknown> | null): void;
  dispatch(spec: TransactionSpec): void;
  scrollSnapshot(): StateEffect<unknown> | null;
}

export function startDocuments(): () => void {
  const stops = [effect(followRuns), effect(followErrors), effect(followWrap)];
  return () => {
    for (const stop of stops) stop();
  };
}

export const tabs: ReadonlySignal<EditorTab[]> = computed(() =>
  records.value.map((d) => {
    const c = d.content.value;
    return { path: d.path.value, kind: c.kind, dirty: c.kind === "text" && c.dirty.value };
  }),
);
/** One function per open text tab, for work that takes several turns: its path now, null once it has closed. */
export const textTabPaths = (): (() => string | null)[] =>
  records
    .peek()
    .filter(textOfDoc)
    .map((d) => () => (isOpen(d) ? d.path.peek() : null));
export const activeTab: ReadonlySignal<string | null> = computed(() => active.value?.path.value ?? null);
export const canSave: ReadonlySignal<boolean> = computed(
  () => tabs.value.find((t) => t.path === activeTab.value)?.dirty ?? false,
);
/** 1-based, whole lines. */
export const selection: ReadonlySignal<[number, number] | null> = linesOfShown();

export function addText(path: string, file: string): void {
  if (find(path)) return;
  records.value = [
    ...records.peek(),
    { path: signal(path), content: signal(textPart(path, file)), scroll: null, marked: null, mayGetFile: false },
  ];
}

export function addDta(path: string): void {
  if (find(path)) return;
  records.value = [
    ...records.peek(),
    {
      path: signal(path),
      content: signal<TextPart | DtaPart>({ kind: "dta" }),
      scroll: null,
      marked: null,
      mayGetFile: false,
    },
  ];
}

export function activate(path: string): void {
  const d = find(path);
  if (d) active.value = d;
}

/** `to`: the tab's new place, 0-based. */
export function moveTab(path: string, to: number): void {
  const d = find(path);
  if (!d) return;
  const rest = records.peek().filter((x) => x !== d);
  records.value = [...rest.slice(0, to), d, ...rest.slice(to)];
}

export function close(path: string): void {
  setAside([path]).close();
}

/** Takes tabs out while a store call decides whether they close, so that nothing can be typed in them meanwhile. */
export function setAside(paths: string[]): { close(): void; putBack(o?: { mayGetFile: boolean }): void } {
  const before = records.peek();
  const docs = before.filter((d) => paths.includes(d.path.peek()));
  const activeBefore = active.peek();
  const shown = attached?.doc;

  if (attached && shown && docs.includes(shown)) shown.scroll = attached.surface.scrollSnapshot();

  batch(() => {
    for (const d of docs) {
      const list = records.peek();
      const i = list.indexOf(d);
      const rest = list.filter((x) => x !== d);
      records.value = rest;
      if (active.peek() === d) active.value = rest[i] ?? rest[i - 1] ?? null;
    }
  });

  const standIn = active.peek();
  return {
    close() {
      for (const d of docs) {
        const path = d.path.peek();
        for (const b of banners.peek())
          if ((b.b === "run-changed" || b.b === "save-failed") && b.path === path) dismiss(b);
      }
    },
    putBack({ mayGetFile } = { mayGetFile: false }) {
      for (const d of docs) d.mayGetFile ||= mayGetFile; // an earlier rename may still land
      const now = records.peek();
      batch(() => {
        records.value = [
          ...before.filter((d) => docs.includes(d) || now.includes(d)),
          ...now.filter((d) => !before.includes(d)),
        ];
        if (active.peek() === standIn) active.value = activeBefore;
      });

      const st = engine.peek();
      clearRunLines(runOn(st) ? st.run : null); // the run may have ended meanwhile
    },
  };
}

export function askClose(path: string): boolean {
  const tab = tabs.peek().find((t) => t.path === path);
  if (!tab) return false;
  if (tab.dirty) {
    openDialog({ d: "close-tab", path });
    return false;
  }
  close(path);
  return true;
}

export function closeUnder(top: string): void {
  for (const t of tabs.peek().filter((t) => within(t.path, top))) close(t.path);
  for (const b of banners.peek()) if (b.b === "not-text" && within(b.path, top)) dismiss(b);
}

export function moved(from: string, to: string): string[] {
  const docs = records.peek().filter((d) => within(d.path.peek(), from));
  const paths: string[] = [];

  batch(() => {
    for (const d of docs) {
      const was = d.path.peek();
      const now = movedPath(was, from, to);
      d.path.value = now;
      paths.push(now);
      const part = textOfDoc(d);
      if (part) updatePart(part, { effects: language.reconfigure(languageExtensions(now)) });

      for (const b of banners.peek())
        if ((b.b === "run-changed" || b.b === "save-failed") && b.path === was) {
          dismiss(b);
          addBanner({ ...b, path: now });
        }
    }
  });
  return paths;
}

/** With no `file`, the tab becomes a .dta. */
export function retype(path: string, file?: string): void {
  const d = find(path);
  if (!d) return;
  d.marked = null;
  d.scroll = null;
  d.content.value = file === undefined ? { kind: "dta" } : textPart(path, file);
}

export type Seen = Text;

export const seenText = (path: string): Seen | undefined => textOfDoc(find(path))?.state.peek().doc;

export const isUnchanged = (path: string, seen: Seen | undefined): boolean => {
  const now = seenText(path);
  return now !== undefined && seen !== undefined && now.eq(seen);
};

export function cancelSave(path: string): void {
  const d = find(path);
  const part = textOfDoc(d);
  // a waiting save() compares the part by identity, so a copy stops it
  if (d && part) d.content.value = { ...part };
}

export function reload(path: string, file: string): void {
  const d = find(path);
  if (!textOfDoc(d)) return;
  d!.content.value = textPart(path, file);
  d!.mayGetFile = false;
  for (const b of banners.peek()) if ((b.b === "run-changed" || b.b === "save-failed") && b.path === path) dismiss(b);
}

/**
 * The store has a new version of the open file; `text` is null when that is not text. "kept": the tab keeps its own
 * text, as an unsaved change to the new version.
 */
export function ranOver(
  path: string,
  text: string | null,
  { cancelsSave = false }: { cancelsSave?: boolean } = {},
): "same" | "shown" | "kept" {
  const d = find(path);
  const part = textOfDoc(d);
  if (!d || !part) return "same";
  d.mayGetFile = false;

  const r = followVersion(part.state.peek().doc.toString(), part.saved.peek(), text);
  if (r.t === "same") return "same";

  const saved = text === null ? null : editorText(text);
  if (r.t === "shown") {
    batch(() => {
      updatePart(part, { changes: { from: r.from, to: r.to, insert: r.insert } });
      d.content.value = textPart(path, text!, part.state.peek());
    });
  } else {
    part.saved.value = saved;

    // Save now writes over the run's file, so it takes that file's line breaks and BOM
    if (text !== null && r.dirty) part.form = formOf(text);
  }

  const dirty = r.t === "kept" && r.dirty;
  if (dirty && cancelsSave) cancelSave(path);

  if (!dirty) for (const b of banners.peek()) if (b.b === "run-changed" && b.path === path) dismiss(b);
  return r.t === "shown" ? "shown" : dirty ? "kept" : "same";
}

/** The file has come, but could not be read. */
export function gotUnreadFile(path: string): void {
  const d = find(path);
  if (!d) return;
  d.mayGetFile = false;
  cancelSave(path);
}

export const mayGetFile = (path: string): boolean => find(path)?.mayGetFile === true;

export const stateOf = (path: string): EditorState | undefined => textOfDoc(find(path))?.state.peek();

export function textOf(path: string): string | null {
  const part = textOfDoc(find(path));
  return part ? fileText(part.state.peek().doc.toString(), part.form, path) : null;
}

export const savedIsText = (path: string): boolean => textOfDoc(find(path))?.saved.peek() !== null;

export function update(path: string, spec: TransactionSpec): void {
  const part = textOfDoc(find(path));
  if (part) updatePart(part, spec);
}

export function edited(state: EditorState): void {
  const part = attached?.part;
  if (part && part.state.peek() !== state) part.state.value = state;
}

// ---- Save ----

/**
 * Saves the text as it is now, under the name the tab has when its turn comes. What happens to the tab before that
 * wins: a tab closed, reloaded or retyped meanwhile is not written.
 */
export async function save(path: string | undefined = activeTab.peek() ?? undefined): Promise<boolean> {
  const d = path ? find(path) : undefined;
  const part = textOfDoc(d);
  if (!d || !part) return false;

  const text = part.state.peek().doc.toString();
  const ours = () => isOpen(d) && d.content.peek() === part;
  let written = d.path.peek();

  const write = async () => {
    const issued = await fileTurn(function* (io) {
      if (!ours()) return null;
      written = d.path.peek();
      const bytes = new TextEncoder().encode(fileText(text, part.form, written));
      return yield* io.issue(written, bytes, d.mayGetFile ? "absent" : undefined);
    });
    return (await issued?.answer) ?? null;
  };

  try {
    const saved = await write().catch((e) => {
      // an earlier Save wrote the file in the way: had the rename landed, the tab would still wait or have dropped this Save
      if (isConflict(e) && !d.mayGetFile) return write();
      throw e;
    });
    if (!saved) return false;
  } catch (e) {
    const message = (e as Error)?.message ?? String(e);
    if (ours()) addBanner({ b: "save-failed", path: d.path.peek(), message });
    say(`${baseName(ours() ? d.path.peek() : written)} couldn't be saved`);
    return false;
  }

  const now = ours() ? d.path.peek() : null;
  if (now !== null) {
    part.saved.value = text;
    part.form = savedForm(part.form, written);
    d.mayGetFile = false;
    for (const b of banners.peek()) if ((b.b === "save-failed" || b.b === "run-changed") && b.path === now) dismiss(b);
  }

  showToast(`Saved ${baseName(now ?? written)}`);
  return true;
}

// ---- the view ----

export function attachView(view: EditorSurface): () => void {
  const mine: Attached = { surface: view, part: null, doc: null };
  attached = mine;

  for (const d of records.peek()) {
    const part = textOfDoc(d);
    if (part) part.state.value = part.state.peek().update({ effects: viewing.reconfigure(view.extensions) }).state;
  }

  const stop = effect(() => {
    const d = shownDoc.value;
    const part = d ? (d.content.value as TextPart) : null;
    untracked(() => {
      if (part === mine.part) return;

      // after a reload the same tab has a new part, which takes over the scroll place of the old one
      const left = mine.doc && isOpen(mine.doc) && textOfDoc(mine.doc) ? mine.doc : null;
      const place = left ? view.scrollSnapshot() : null;
      if (left && left !== d) left.scroll = place;
      const scroll = d && d === left ? place : (d?.scroll ?? null);

      mine.part = part;
      mine.doc = d;
      view.show(part?.state.peek() ?? null, scroll);
    });
  });

  return () => {
    stop();
    if (attached === mine) attached = null;
  };
}
