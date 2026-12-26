// The editor's view (docs/design/SPEC.md, sections 3.3 and 4): one CodeMirror 6 view, mounted once, which shows the
// active text tab of controllers/documents.ts (attachView). mount() fills editorCommands.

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

const showing = signal(false); // the view shows a text tab (else the empty view)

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
  // a held Ctrl/Cmd+Enter runs once: its repeats do nothing (no second run, no toast)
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

/** `path` when it is an open text tab. */
const openTextPath = (path: string | null): string | null => (path && stateOf(path) ? path : null);

/** The active tab's path when it is a text tab. */
const activeTextPath = (): string | null => openTextPath(activeTab.value);

/** Send a run. A `keyed` run (Ctrl/Cmd+Enter) has no disabled button to show that Run is off, so one the engine does
 *  not take (requestRun: refused) says why in a toast. */
function start(code: string, head: RunHead, keyed: boolean) {
  codeOf.set(head, code);
  if (requestRun(code, head).how !== "refused" || !keyed) return;
  const words = refusedRunWords(engine.value.s);
  if (words) showToast(words, "error");
}

/** Run a whole file: `ofPath` (the reset banner's "Run the file again" names the file whose run it cut), or the active
 *  tab. */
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

/** Ctrl/Cmd+Enter: with no engine, what the "Start engine" button does (where it can do nothing, a toast says why);
 *  else Run selection with a selection, else Run; on a tab that is not a .do or .ado file, a toast says why it runs
 *  nothing. It runs nothing when it starts the engine, even once the engine is
 *  ready. */
function runEither() {
  const offer = startEngine();
  if (offer !== null) {
    const words = offer === "off" ? refusedRunWords(engine.value.s) : null;
    if (words) showToast(words, "error");
    return;
  }

  if (activeRunRefusal.value) {
    showToast(activeRunRefusal.value, "error"); // a tab that is not a .do or .ado file
    return;
  }

  if (selection.value) runSelection(true);
  else runFile(true);
}

async function goToLine(line: number, path: string | undefined = activeTab.value ?? undefined) {
  if (!path) return;
  await openFile(path); // opens it, or only makes it the active tab (and the Editor view on a phone)
  editorAsked.value = { path, line }; // taken once the page has drawn it
}

/** Take a request in `editorAsked`, from Editor's render: Go to line in the file shown. */
function takeAsk(view: EditorView | null, ask: { path: string; line: number }) {
  editorAsked.value = null;
  if (!view || !showing.value || activeTab.value !== ask.path) return;
  const n = Math.min(Math.max(1, ask.line), view.state.doc.lines);
  const at = view.state.doc.line(n).from;
  view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
  view.focus();
}

/** The registry's target `editor` (state/focus-targets.ts): the element that takes the focus, without changing the active tab or
 *  the phone's view. `[data-editor]` marks it for a text tab and for no tab:
 *  - a text tab shown: CodeMirror's content;
 *  - no tab open: the empty view;
 *  - a .dta tab active: its tab in "Open files", else the first enabled button of its view (Load); neither is
 *    `[data-editor]`;
 *  - the Editor pane hidden (a phone on another view): the element is not shown, so the focus does not move. */
function focusTarget(view: EditorView | null, empty: HTMLElement | null): HTMLElement | null {
  if (view && showing.value) return view.contentDOM;
  const active = tabs.value.find((t) => t.path === activeTab.value);
  if (!active || active.kind === "text") return empty;
  return shownElement("open-file-tab") ?? shownElement("dta-load");
}

const focusIn = (view: EditorView | null, el: HTMLElement) =>
  view && el === view.contentDOM ? view.focus() : el.focus();

/** Ctrl/Cmd+S anywhere on the page, the editor too, saves the active tab, once while the key is held. With a dialog
 *  open it saves nothing, so no Save begins behind a dialog that is about to decide what happens to the file. Not
 *  CodeMirror's "Mod-s": Mod is Cmd alone on Apple devices, where Ctrl+S in the editor was swallowed and saved
 *  nothing. */
function onKey(e: KeyboardEvent) {
  if (isRunKey(e)) return onRunKey(e);
  if (!isSaveKey(e)) return;
  e.preventDefault();
  if (e.repeat || dialog.value) return;
  void save();
}

const TEXT_LESS_INPUTS = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);

/** Whether `target` takes typed text: a textarea, an input of a text-like type, or an editable element
 *  (`isContentEditable` is false under contenteditable="false", and true under an editable ancestor). A checkbox, radio
 *  or button does not. */
function isTextEntry(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) return !TEXT_LESS_INPUTS.has(target.type);
  return target instanceof HTMLElement && target.isContentEditable;
}

/** Ctrl/Cmd+Enter anywhere on the page does what the toolbar's Run does (runEither). Not with a dialog open, and not in
 *  another text field, which keeps the key. In the editor CodeMirror's keymap has run it already. A held key runs
 *  once. */
function onRunKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || dialog.value) return;

  // an open menu: nothing runs, and its focused item is not picked
  if (openMenuState.value) return e.preventDefault();
  if (isTextEntry(e.target)) return;
  e.preventDefault(); // also keeps a focused button from taking the Enter as a press
  if (!e.repeat) runEither();
}

/** Make the view in `host`, keep it in `view` until the unmount, attach it to the documents and fill editorCommands.
 *  Called once, when Editor mounts. */
function mount(host: HTMLElement, view: RefObject<EditorView | null>) {
  const v = new EditorView({ parent: host, state: emptyState });
  view.current = v;

  // the shown document takes each change of the view's state
  const follow = EditorView.updateListener.of((u) => {
    if (u.view === v && u.state !== u.startState) edited(u.state);
  });

  editorCommands.runFile = (path) => runFile(false, path);
  editorCommands.runSelection = () => runSelection();
  editorCommands.goToLine = (line, path) => {
    void goToLine(line, path);
  };

  // Where the shown text was last seen. A scroller under a hidden pane (a phone on another view) reads scrollTop 0 and
  // ignores a new one, though the browser keeps its place, so a snapshot taken then is taken from here.
  let lastScroll: StateEffect<unknown> | null = null;

  // a new view is at the top: line 1 with no offset, and no sideways scroll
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
      // CodeMirror applies it at its next measure in which the view has a height: once a hidden pane is shown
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
