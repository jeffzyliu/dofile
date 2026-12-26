// The phone's on-screen keyboard. While it is open, <html> has `data-keyboard` and `--vv-height`, and app.css fits the
// page above it. The iPhone measurements: docs/phone-keyboard-experiment.md.

import { EditorView } from "@codemirror/view";

const CARET_MARGIN = 24; // px, from the editor's edges

const isTextField = (el: Element | null | undefined) =>
  Boolean(
    el?.matches?.(
      "input:not([type=checkbox], [type=radio], [type=range], [type=file], [type=button], [type=submit], [type=reset]), textarea, [contenteditable]:not([contenteditable=false])",
    ),
  );

const TAP_PX = 4; // a shorter move has no clear axis

/** (dx, dy) is the finger's move: a finger going up (dy > 0) scrolls towards the end. */
const scrolls = (el: Element, dx: number, dy: number) => {
  const style = getComputedStyle(el);
  const room = (overflow: string, at: number, end: number, move: number) =>
    /auto|scroll/.test(overflow) && (move > 0 ? at < end - 1 : move < 0 ? at > 0 : at > 0 || at < end - 1);
  const y = room(style.overflowY, el.scrollTop, el.scrollHeight - el.clientHeight, dy);
  const x = room(style.overflowX, el.scrollLeft, el.scrollWidth - el.clientWidth, dx);
  return Math.max(Math.abs(dx), Math.abs(dy)) < TAP_PX ? x || y : Math.abs(dy) >= Math.abs(dx) ? y : x;
};

/**
 * Whether the touch is on selected text, so that its handles can be dragged. Not on what merely contains the selection:
 * the page always does, and the drag guard would be off.
 */
const selecting = (target: Element) => {
  const selection = globalThis.getSelection?.();
  const field = target as HTMLInputElement; // getSelection() does not cover a field's own selection
  return (
    (selection?.isCollapsed === false &&
      selection.containsNode(target, true) &&
      !target.contains(selection.getRangeAt(0).commonAncestorContainer)) ||
    (field.selectionStart ?? 0) !== (field.selectionEnd ?? 0)
  );
};

function revealCaret() {
  const active = globalThis.document?.activeElement;
  const editor = active?.closest<HTMLElement>(".cm-editor");
  const view = editor ? EditorView.findFromDOM(editor) : null;
  // CodeMirror's own scroll waits for the final layout, and finds the caret on an empty line, where a DOM range has no
  // box
  if (view)
    view.dispatch({
      effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: "nearest", yMargin: CARET_MARGIN }),
    });
  else if (active?.matches?.("input, textarea") && isTextField(active)) active.scrollIntoView({ block: "nearest" });
}

/** A keyboard is about 260 px or more; Safari's toolbars change the height by less. */
export const KEYBOARD_MIN_PX = 120;
/** On an iPhone the last event of an opening came about 300 ms after the tap. */
export const SETTLE_MS = 300;

export function watchViewport({
  vv = globalThis.visualViewport,
  root = globalThis.document?.documentElement,
  layoutHeight = () => root.clientHeight,
  layoutWidth = () => root.clientWidth,
  typing = () => isTextField(globalThis.document?.activeElement),
  enabled = () => true,
  scrollTop = () => {
    globalThis.scrollTo(0, 0);
    if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
  },
  panned = () => (globalThis.scrollY ?? 0) > 0,
  later = (fn: () => void, ms = 0) => setTimeout(fn, ms),
  reveal = revealCaret,
  touch = globalThis.document,
  canScroll = scrolls,
  onSelection = selecting,
}: {
  vv?: VisualViewport | null;
  root?: HTMLElement;
  layoutHeight?: () => number;
  layoutWidth?: () => number;
  typing?: () => boolean;
  enabled?: () => boolean;
  scrollTop?: () => void;
  panned?: () => boolean;
  later?: (fn: () => void, ms?: number) => unknown;
  reveal?: () => void;
  touch?: EventTarget;
  canScroll?: (el: Element, dx: number, dy: number) => boolean;
  onSelection?: (target: Element) => boolean;
} = {}): { update: () => void; stop: () => void } {
  if (!vv || !root) return { update: () => {}, stop: () => {} };

  let width = 0;
  let tallest = 0; // at this width
  let quiet = 0; // counts the updates, so that only the last one's timer reveals

  // The drag guard. With the keyboard open, iOS lets a drag scroll the window from anything that cannot scroll itself,
  // even with overflow: hidden, and touch-action did not stop it. So a move that nothing under the finger can follow is
  // cancelled. Its limits: docs/phone-keyboard-experiment.md.
  let x = 0;
  let y = 0;
  let guarding = false;

  const start = (e: Event) => {
    ({ clientX: x, clientY: y } = (e as TouchEvent).touches[0]);
  };

  const drag = (e: Event) => {
    const { touches } = e as TouchEvent;
    if (touches.length !== 1) return; // a pinch

    const [dx, dy] = [x - touches[0].clientX, y - touches[0].clientY];
    ({ clientX: x, clientY: y } = touches[0]);
    const target = e.target as Element;
    if (onSelection(target)) return;
    for (let el: Element | null = target; el; el = el.parentElement) if (canScroll(el, dx, dy)) return;
    e.preventDefault();
  };

  const guard = (on: boolean) => {
    if (on === guarding) return;
    guarding = on;
    const listen = on ? "addEventListener" : "removeEventListener";
    touch?.[listen]("touchstart", start, { passive: true, capture: true });
    touch?.[listen]("touchmove", drag, { passive: false, capture: true });
  };

  const update = () => {
    const h = layoutHeight();
    const w = layoutWidth();

    if (w !== width) {
      width = w;
      tallest = 0;
    }

    tallest = Math.max(tallest, h);

    // a pinch zoom shrinks the visual viewport too
    const unzoomed = Math.abs(vv.scale - 1) < 0.01;

    // iOS Safari, and Chrome 108+ and Firefox 132+ on Android: the keyboard shrinks only the visual viewport
    const covered = h - vv.height > KEYBOARD_MIN_PX;

    // an older browser shrinks the layout viewport with it
    const shrunk = typing() && tallest - h > KEYBOARD_MIN_PX;
    const open = enabled() && unzoomed && (covered || shrunk);

    if (open) {
      const opening = !("keyboard" in root.dataset);
      root.style.setProperty("--vv-height", `${vv.height}px`);
      root.dataset.keyboard = "";

      // Safari pans the page to the focused field before we hear of it
      if (vv.offsetTop > 0 || panned()) scrollTop();
      guard(true);

      // scrolling back hid the caret again; the viewport may still move, so once more when it is quiet
      if (opening) reveal();

      const n = ++quiet;
      later(() => {
        if (n === quiet && "keyboard" in root.dataset) reveal();
      }, SETTLE_MS);
    } else if ("keyboard" in root.dataset) {
      root.style.removeProperty("--vv-height");
      delete root.dataset.keyboard;
      guard(false);

      // a late scroll can leave the page panned, and .app short
      if (panned()) scrollTop();
    }
  };

  // after the focus event, when activeElement has moved
  const soon = () => later(update);
  vv.addEventListener("resize", update);
  vv.addEventListener("scroll", update);
  root.addEventListener?.("focusin", soon);
  root.addEventListener?.("focusout", soon);
  update();

  return {
    update,
    stop: () => {
      guard(false);
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      root.removeEventListener?.("focusin", soon);
      root.removeEventListener?.("focusout", soon);
    },
  };
}
