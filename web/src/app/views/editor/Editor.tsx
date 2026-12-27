import type { StateEffect } from "@codemirror/state";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { signal } from "@preact/signals-core";
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";

import { shownElement } from "#app/state/focus-targets.ts";
import { dialog } from "#app/state/notices.ts";

import { activeTab, attachView, edited, save, tabs } from "#app/controllers/documents.ts";
import { editorAsked, runByKey } from "#app/controllers/editor-commands.ts";

import { openMenuState } from "#app/ui/controls/Menu.tsx";
import { useFocusTarget } from "#app/ui/focus/hooks.ts";

import { isRunKey, isSaveKey } from "./keys.ts";

const showing = signal(false);

// Ctrl or Cmd on every platform, not CodeMirror's "Mod" (Cmd alone on Apple devices)
const runKey = () => {
  runByKey();
  return true;
};
const keys = keymap.of([
  { key: "Ctrl-Enter", run: runKey },
  { key: "Meta-Enter", run: runKey },
]);

const emptyState = EditorState.create({ doc: "", extensions: [EditorState.readOnly.of(true)] });

function takeAsk(view: EditorView | null, ask: { path: string; line: number }) {
  editorAsked.value = null;
  if (!view || !showing.value || activeTab.value !== ask.path) return;
  const n = Math.min(Math.max(1, ask.line), view.state.doc.lines);
  const at = view.state.doc.line(n).from;
  view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
  view.focus();
}

function focusTarget(view: EditorView | null, empty: HTMLElement | null): HTMLElement | null {
  if (view && showing.value) return view.contentDOM;
  const active = tabs.value.find((t) => t.path === activeTab.value);
  if (!active || active.kind === "text") return empty;
  return shownElement("open-file-tab") ?? shownElement("dta-load");
}

const focusIn = (view: EditorView | null, el: HTMLElement) =>
  view && el === view.contentDOM ? view.focus() : el.focus();

/** Nothing is saved behind a dialog, which may be about to decide what happens to the file. */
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
  if (!e.repeat) runByKey();
}

/**
 * An Enter still held from the button that moved the focus here types no lines, and a held Ctrl or Cmd+Enter runs once.
 * It listens on the host, ahead of CodeMirror, which on iOS sends an Enter again as a new press.
 */
function ignoreHeldEnterIn(host: HTMLElement) {
  let enterBeganHere = false;
  const onFocus = () => {
    enterBeganHere = false;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter") return;
    if (!e.repeat) enterBeganHere = true;
    if (!e.repeat || (enterBeganHere && !e.ctrlKey && !e.metaKey)) return;

    e.preventDefault();
    e.stopPropagation();
  };

  host.addEventListener("focusin", onFocus, true);
  host.addEventListener("keydown", onKeyDown, true);
  return () => {
    host.removeEventListener("focusin", onFocus, true);
    host.removeEventListener("keydown", onKeyDown, true);
  };
}

function mount(host: HTMLElement, view: RefObject<EditorView | null>) {
  const v = new EditorView({ parent: host, state: emptyState });
  view.current = v;

  const follow = EditorView.updateListener.of((u) => {
    if (u.view === v && u.state !== u.startState) edited(u.state);
  });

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
  const allowHeldEnter = ignoreHeldEnterIn(host);
  return () => {
    allowHeldEnter();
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
