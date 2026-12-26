import { useLayoutEffect, useRef } from "preact/hooks";

import { focusStable } from "#app/state/focus-targets.ts";

import type { Get } from "#app/ui/dom/element.ts";
import { useElement } from "#app/ui/dom/element.ts";

// The opener of a modal that has closed but not yet given the focus back. A modal opened in that moment takes it over.
const leaving: { opener: HTMLElement | null } = { opener: null };

const isShown = (el: HTMLElement) => el.getClientRects().length > 0;

function wrapTab(e: KeyboardEvent, root: HTMLElement) {
  const stops = [...root.querySelectorAll<HTMLElement>("button:not([disabled])")].filter(isShown);
  if (!stops.length) return;
  const first = stops[0];
  const last = stops[stops.length - 1];
  const now = document.activeElement;
  if (!root.contains(now) || (e.shiftKey && (now === first || now === root))) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  } else if (!e.shiftKey && now === last) {
    e.preventDefault();
    first.focus();
  }
}

interface ModalTrap {
  first: (root: HTMLElement) => HTMLElement | null;
  // both only for a root that is not a native <dialog>, which gets a cancel event from the browser
  onEscape?: () => void;
  onKey?: (e: KeyboardEvent) => void;
}

export function useModalTrap<T extends HTMLElement = HTMLElement>(options: ModalTrap & { get?: Get<T> }) {
  const { ref, el: read } = useElement(options.get);
  const latest = useRef(options);
  latest.current = options;

  useLayoutEffect(() => {
    const el = read()!;
    const isNative = el instanceof HTMLDialogElement;
    const active = document.activeElement;
    const opener = active instanceof HTMLElement && active !== document.body ? active : leaving.opener;

    if (isNative) {
      // else the browser itself gives the focus back on close() (WebKit does), before an answer can place it
      opener?.blur();
      if (!el.open) el.showModal();
    }

    latest.current.first(el)?.focus();

    const onKey = (e: KeyboardEvent) => {
      // a native dialog is open over this root
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") {
        if (!latest.current.onEscape) return;
        e.preventDefault();
        latest.current.onEscape();
      } else if (e.key === "Tab") {
        wrapTab(e, el);
      } else {
        latest.current.onKey?.(e);
      }
    };

    if (!isNative) document.addEventListener("keydown", onKey);

    return () => {
      if (!isNative) document.removeEventListener("keydown", onKey);
      if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
      if (isNative && el.open) el.close();

      leaving.opener = opener;
      queueMicrotask(() => {
        if (leaving.opener === opener) leaving.opener = null;
        // what closed the modal has placed the focus
        if (document.activeElement && document.activeElement !== document.body) return;
        if (opener?.isConnected) opener.focus();

        // the opener could not take it (it may be disabled by now)
        if (!document.activeElement || document.activeElement === document.body) focusStable();
      });
    };
  }, []);
  return ref;
}
