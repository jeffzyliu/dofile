import { signal } from "@preact/signals";
import { useRef } from "preact/hooks";

import type { EditorTab } from "#app/types.ts";

import { tabLabels } from "#app/lib/files/tree.ts";

import { fromNothing } from "#app/state/focus-targets.ts";

import { focusAfterClose } from "#app/controllers/close-focus.ts";
import { activate, activeTab, askClose, tabs } from "#app/controllers/documents.ts";

import { UnsavedDot } from "#app/ui/controls/UnsavedDot.tsx";
import { useFocusRequest, useFocusTarget } from "#app/ui/focus/hooks.ts";
import { roveKey } from "#app/ui/focus/keys.ts";

const tabId = (i: number) => `file-tab-${i}`;

// the tab that takes the focus when it is drawn
const tabAsked = signal<string | null>(null);

function FileTab({
  t,
  i,
  at,
  label,
  close,
  list,
}: {
  t: EditorTab;
  i: number;
  at: number;
  label: string;
  close: (path: string, keyboard: boolean) => void;
  list: () => HTMLElement | null;
}) {
  const el = useFocusTarget<HTMLDivElement>("open-file-tab", { get: (own) => (i === at ? own : null) });
  useFocusRequest({
    asked: tabAsked.value === t.path,
    end: () => {
      tabAsked.value = null;
    },
    // a closed tab leaves the focus on nothing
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
      aria-keyshortcuts="Delete"
      tabIndex={i === at || (at < 0 && i === 0) ? 0 : -1}
      title={t.path}
      onClick={() => {
        activate(t.path);
      }}
      onAuxClick={(e) => {
        if (e.button === 1) close(t.path, false); // the middle button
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
  const list = tabs.value;
  if (!list.length) return null;

  const labels = tabLabels(list.map((t) => t.path));
  const at = list.findIndex((t) => t.path === activeTab.value);

  const select = (i: number) => {
    tabAsked.value = list[i].path;
    activate(list[i].path);
  };

  const close = (path: string, keyboard: boolean) => {
    if (askClose(path) && keyboard) focusAfterClose();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return; // Alt+Left is the browser's Back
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
    <div ref={strip} role="tablist" aria-label="Open files" class="tabstrip file-tabs" onKeyDown={onKeyDown}>
      {list.map((t, i) => (
        <FileTab key={t.path} t={t} i={i} at={at} label={labels[i]} close={close} list={() => strip.current} />
      ))}
    </div>
  );
}
