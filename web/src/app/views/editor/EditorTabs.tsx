import { signal } from "@preact/signals";
import { useRef } from "preact/hooks";

import type { EditorTab } from "#app/types.ts";

import { tabPlace } from "#app/lib/editor/tab-order.ts";
import { baseName, tabLabels } from "#app/lib/files/tree.ts";

import { fromNothing } from "#app/state/focus-targets.ts";
import { say } from "#app/state/notices.ts";

import { focusAfterClose } from "#app/controllers/close-focus.ts";
import { activate, activeTab, askClose, moveTab, tabs } from "#app/controllers/documents.ts";

import { UnsavedDot } from "#app/ui/controls/UnsavedDot.tsx";
import { useFocusRequest, useFocusTarget } from "#app/ui/focus/hooks.ts";
import { roveKey } from "#app/ui/focus/keys.ts";

const tabId = (i: number) => `file-tab-${i}`;

const tabAsked = signal<string | null>(null);

const DRAG_FROM_PX = 5; // a click may move the mouse a little

/** By the mouse only: a finger scrolls the strip. */
function useTabDrag(strip: () => HTMLElement | null) {
  const drag = useRef<{ path: string; fromX: number; moving: boolean } | null>(null);

  return {
    press(e: PointerEvent, path: string) {
      if (e.pointerType !== "mouse" || e.button !== 0 || (e.target as HTMLElement).closest(".x")) return;
      drag.current = { path, fromX: e.clientX, moving: false };
    },

    move(e: PointerEvent) {
      const d = drag.current;
      const el = strip();
      if (!d || !el) return;
      // let go outside the strip, before the drag began
      if (!(e.buttons & 1)) return this.end();

      if (!d.moving) {
        if (Math.abs(e.clientX - d.fromX) < DRAG_FROM_PX) return;
        d.moving = true;
        // the strip, not the tab: a tab that changes its place in the page loses the pointer
        el.setPointerCapture(e.pointerId);
        activate(d.path);
      }

      const from = tabs.peek().findIndex((t) => t.path === d.path);
      if (from < 0) return;
      const to = tabPlace(
        [...el.children].map((tab) => tab.getBoundingClientRect()),
        from,
        e.clientX,
      );
      if (to === from) return;
      tabAsked.value = d.path;
      moveTab(d.path, to);
    },

    end() {
      drag.current = null;
    },
  };
}

function FileTab({
  t,
  i,
  at,
  label,
  close,
  press,
  list,
}: {
  t: EditorTab;
  i: number;
  at: number;
  label: string;
  close: (path: string, keyboard: boolean) => void;
  press: (e: PointerEvent, path: string) => void;
  list: () => HTMLElement | null;
}) {
  const el = useFocusTarget<HTMLDivElement>("open-file-tab", { get: (own) => (i === at ? own : null) });
  useFocusRequest({
    asked: tabAsked.value === t.path,
    end: () => {
      tabAsked.value = null;
    },
    from: (focused) => fromNothing(focused) || !!list()?.contains(focused),
    get: () => el.current,
  });

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the tablist has the keys; a tab holds the ×, so it cannot be a button
    <div
      ref={el}
      id={tabId(i)}
      role="tab"
      class={`tab${i === at ? " on" : ""}`}
      aria-selected={i === at}
      aria-keyshortcuts="Delete Shift+ArrowLeft Shift+ArrowRight"
      tabIndex={i === at || (at < 0 && i === 0) ? 0 : -1}
      title={t.path}
      onPointerDown={(e) => press(e, t.path)}
      onClick={() => {
        activate(t.path);
      }}
      onAuxClick={(e) => {
        if (e.button === 1) close(t.path, false);
      }}
    >
      <span class="tl" data-label={label}>
        {label}
      </span>
      {t.dirty && <UnsavedDot />}
      <span
        class="x"
        aria-hidden="true"
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          close(t.path, false);
        }}
      >
        ×
      </span>
    </div>
  );
}

export function EditorTabs() {
  const strip = useRef<HTMLDivElement>(null);
  const drag = useTabDrag(() => strip.current);
  const list = tabs.value;
  if (!list.length) return null;

  const labels = tabLabels(list.map((t) => t.path));
  const at = list.findIndex((t) => t.path === activeTab.value);

  const select = (i: number) => {
    tabAsked.value = list[i].path;
    activate(list[i].path);
  };

  const shift = (to: number) => {
    if (at < 0 || to < 0 || to >= list.length) return;
    const { path } = list[at];
    tabAsked.value = path;
    moveTab(path, to);
    say(`${baseName(path)}: tab ${to + 1} of ${list.length}`);
  };

  const close = (path: string, keyboard: boolean) => {
    if (askClose(path) && keyboard) focusAfterClose();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      return shift(e.key === "ArrowLeft" ? at - 1 : at + 1);
    }

    const next = roveKey(e, at, list.length, { axis: "x", wrap: true });
    if (next !== null) {
      e.preventDefault();
      select(next);
    } else if (e.key === "Delete" && at >= 0) {
      e.preventDefault();
      close(list[at].path, true);
    }
  };

  return (
    <div
      ref={strip}
      role="tablist"
      aria-label="Open files"
      class="tabstrip file-tabs"
      onKeyDown={onKeyDown}
      onPointerMove={drag.move}
      onPointerUp={drag.end}
      onPointerCancel={drag.end}
    >
      {list.map((t, i) => (
        <FileTab
          key={t.path}
          t={t}
          i={i}
          at={at}
          label={labels[i]}
          close={close}
          press={drag.press}
          list={() => strip.current}
        />
      ))}
    </div>
  );
}
