import type { StateEffect } from "@codemirror/state";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { signal } from "@preact/signals-core";
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";

import type { RunHead } from "#app/types.ts";

import { wholeLines } from "#app/lib/editor/codemirror.ts";
import { refusedRunWords } from "#app/lib/run/words.ts";

import { engine } from "#app/state/engine.ts";
import { shownElement } from "#app/state/focus-targets.ts";
import { dialog, showToast } from "#app/state/notices.ts";

import { activeTab, attachView, edited, save, selection, stateOf, tabs } from "#app/controllers/documents.ts";
import { codeOf, editorAsked, editorCommands } from "#app/controllers/editor-commands.ts";
import { openFile } from "#app/controllers/file-open.ts";
import { requestRun } from "#app/controllers/run.ts";
import { activeRunRefusal } from "#app/controllers/runnable.ts";
import { startEngine } from "#app/controllers/start.ts";

import { openMenuState } from "#app/ui/controls/Menu.tsx";
import { useFocusTarget } from "#app/ui/focus/hooks.ts";

import { isRunKey, isSaveKey } from "./keys.ts";

const showing = signal(false);

// Ctrl or Cmd on every platform, not CodeMirror's "Mod" (Cmd alone on Apple devices)
const runKey = () => {
  runEither();
  return true;
};
const keys = [
  keymap.of([
    { key: "Ctrl-Enter", run: runKey },
    { key: "Meta-Enter", run: runKey },
  ]),
  Prec.highest(
    EditorView.domEventHandlers({
      keydown: (e) => {
        if (!(e.repeat && e.key === "Enter" && (e.ctrlKey || e.metaKey))) return false;
        e.preventDefault();
        return true;
      },
    }),
  ),
];

const emptyState = EditorState.create({ doc: "", extensions: [EditorState.readOnly.of(true)] });

const openTextPath = (path: string | null): string | null => (path && stateOf(path) ? path : null);

const activeTextPath = (): string | null => openTextPath(activeTab.value);

/** A `keyed` run has no disabled button to show that Run is off, so a toast says why. */
function start(code: string, head: RunHead, keyed: boolean) {
  codeOf.set(head, code);
  if (requestRun(code, head).how !== "refused" || !keyed) return;
  const words = refusedRunWords(engine.value.s);
  if (words) showToast(words, "error");
}

function runFile(keyed = false, ofPath?: string) {
  const path = ofPath === undefined ? activeTextPath() : openTextPath(ofPath);
  if (!path) {
    showToast("No file is open to run", "error");
    return;
  }
  start(stateOf(path)!.doc.toString(), { kind: "file", path, fresh_locals: true }, keyed);
}

function runSelection(keyed = false) {
  const path = activeTextPath();
  const st = path ? stateOf(path) : undefined;
  const lines = st ? wholeLines(st) : null;
  if (!path || !st || !lines) return;
  const code = st.doc.sliceString(st.doc.line(lines[0]).from, st.doc.line(lines[1]).to);
  start(code, { kind: "selection", path, lines, fresh_locals: false }, keyed);
}

/** Ctrl/Cmd+Enter: what the toolbar's button would do now, or a toast that says why nothing runs. */
function runEither() {
  const offer = startEngine();
  if (offer !== null) {
    const words = offer === "off" ? refusedRunWords(engine.value.s) : null;
    if (words) showToast(words, "error");
    return;
  }

  if (activeRunRefusal.value) {
    showToast(activeRunRefusal.value, "error");
    return;
  }

  if (selection.value) runSelection(true);
  else runFile(true);
}

async function goToLine(line: number, path: string | undefined = activeTab.value ?? undefined) {
  if (!path) return;
  await openFile(path);
  editorAsked.value = { path, line }; // taken once the page has drawn it
}

function takeAsk(view: EditorView | null, ask: { path: string; line: number }) {
  editorAsked.value = null;
  if (!view || !showing.value || activeTab.value !== ask.path) return;
  const n = Math.min(Math.max(1, ask.line), view.state.doc.lines);
  const at = view.state.doc.line(n).from;
  view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
  view.focus();
}

/** What stands in the editor's place now, found without changing the active tab or the phone's view. */
function focusTarget(view: EditorView | null, empty: HTMLElement | null): HTMLElement | null {
  if (view && showing.value) return view.contentDOM;
  const active = tabs.value.find((t) => t.path === activeTab.value);
  if (!active || active.kind === "text") return empty;
  return shownElement("open-file-tab") ?? shownElement("dta-load");
}

const focusIn = (view: EditorView | null, el: HTMLElement) =>
  view && el === view.contentDOM ? view.focus() : el.focus();

/**
 * On the page, not CodeMirror's "Mod-s": Mod is Cmd alone on Apple devices, where Ctrl+S then saved nothing. Nothing is
 * saved behind a dialog, which may be about to decide what happens to the file.
 */
function onKey(e: KeyboardEvent) {
  if (isRunKey(e)) return onRunKey(e);
  if (!isSaveKey(e)) return;
  e.preventDefault();
  if (e.repeat || dialog.value) return;
  void save();
}

const TEXT_LESS_INPUTS = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);

function isTextEntry(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) return !TEXT_LESS_INPUTS.has(target.type);
  return target instanceof HTMLElement && target.isContentEditable;
}

/** Outside the editor, whose own keymap has run it already. */
function onRunKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || dialog.value) return;

  // or the menu's focused item takes the Enter
  if (openMenuState.value) return e.preventDefault();
  if (isTextEntry(e.target)) return;
  e.preventDefault(); // or a focused button takes the Enter as a press
  if (!e.repeat) runEither();
}

function mount(host: HTMLElement, view: RefObject<EditorView | null>) {
  const v = new EditorView({ parent: host, state: emptyState });
  view.current = v;

  const follow = EditorView.updateListener.of((u) => {
    if (u.view === v && u.state !== u.startState) edited(u.state);
  });

  editorCommands.runFile = (path) => runFile(false, path);
  editorCommands.runSelection = () => runSelection();
  editorCommands.goToLine = (line, path) => {
    void goToLine(line, path);
  };

  // the last place seen while shown: a hidden scroller (a phone on another view) reads scrollTop 0
  let lastScroll: StateEffect<unknown> | null = null;

  const TOP = v.scrollSnapshot();
  const isLaidOut = () => v.scrollDOM.getClientRects().length > 0;

  const onScroll = () => {
    if (isLaidOut()) lastScroll = v.scrollSnapshot();
  };
  v.scrollDOM.addEventListener("scroll", onScroll);

  const detach = attachView({
    extensions: [keys, follow],
    show(state, scroll) {
      const next = state ?? emptyState;
      const fresh = v.state !== next;
      if (fresh) v.setState(next);
      showing.value = state !== null;
      if (!fresh || !state) return;
      lastScroll = scroll;
      // CodeMirror applies it once the view has a height: a hidden pane, when it is shown
      v.dispatch({ effects: scroll ?? TOP });
    },
    dispatch: (spec) => v.dispatch(spec),
    scrollSnapshot: () => (isLaidOut() ? v.scrollSnapshot() : lastScroll),
  });

  addEventListener("keydown", onKey);
  return () => {
    detach();
    v.scrollDOM.removeEventListener("scroll", onScroll);
    removeEventListener("keydown", onKey);
    v.destroy();
    view.current = null;
    showing.value = false;
  };
}

export function Editor() {
  const host = useRef<HTMLDivElement>(null);
  const emptyRef = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);

  useEffect(() => mount(host.current!, view), []);
  useFocusTarget("editor", {
    get: () => focusTarget(view.current, emptyRef.current),
    focus: (el) => focusIn(view.current, el),
  });

  const ask = editorAsked.value;
  useLayoutEffect(() => {
    if (ask) takeAsk(view.current, ask);
  }, [ask]);

  const none = !showing.value;
  return (
    <div class="editor-host">
      <div class="editor-empty" ref={emptyRef} data-editor={none ? "" : undefined} tabIndex={-1} hidden={!none}>
        {"No file is open: open one from the file list."}
      </div>
      <div class="editor-cm" ref={host} hidden={none} />
    </div>
  );
}
