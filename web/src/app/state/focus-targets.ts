// Components register named focus targets, and callers move the focus to one by name.

import type { ReadonlySignal } from "@preact/signals-core";
import { signal } from "@preact/signals-core";

interface Entry {
  name: TargetName;
  key: string | undefined;
  get: () => HTMLElement | null;
  focus: (el: HTMLElement) => void;
}

const entries = new Set<Entry>();

const isShown = (el: HTMLElement | null): el is HTMLElement => !!el?.isConnected && el.getClientRects().length > 0;

// A request with no key finds only an entry with none, so a tree row registers twice: by its path, and as the row that
// Tab reaches.
const shownEntry = (name: TargetName, key?: string) => {
  for (const entry of entries) {
    if (entry.name !== name || entry.key !== key) continue;
    const el = entry.get();
    if (isShown(el)) return { entry, el };
  }
  return null;
};

interface FocusRequest {
  name: TargetName;
  key: string | undefined;
  from: From;
}

const waiting = signal<FocusRequest | null>(null);

export type From = (at: Element | null) => boolean;
export const fromNothing: From = (at) => !at || at === at.ownerDocument.body;
export const fromAnywhere: From = () => true;

export const TARGET_NAMES = [
  "editor",
  "open-file-tab",
  "dta-load",
  "more-actions",
  "tree",
  "find-field",
  "files-toggle",
] as const;
export type TargetName = (typeof TARGET_NAMES)[number];

export function register(
  name: TargetName,
  {
    // called at each use, so one entry can follow an element that changes
    get,
    key,
    focus = (el) => el.focus(),
  }: { get: () => HTMLElement | null; key?: string; focus?: (el: HTMLElement) => void },
): () => void {
  const entry: Entry = { name, key, get, focus };
  entries.add(entry);
  return () => {
    entries.delete(entry);
  };
}

export function shownElement(name: TargetName, key?: string): HTMLElement | null {
  return shownEntry(name, key)?.el ?? null;
}

export function focusNow(name: TargetName, key?: string): boolean {
  const hit = shownEntry(name, key);
  if (!hit) return false;
  hit.entry.focus(hit.el);
  return hit.el.ownerDocument.activeElement === hit.el;
}

/** Where the focus goes when what held it leaves the page, so that it never ends on <body>. */
export function focusStable() {
  if (!focusNow("editor")) focusNow("more-actions");
}
export const focusRequest: ReadonlySignal<FocusRequest | null> = waiting;

/** For a target that is not drawn yet: it takes the focus on its next render, if `from` allows. */
export function ask(name: TargetName, { key, from }: { key?: string; from: From }) {
  waiting.value = { name, key, from };
}

export function cancel(name: TargetName) {
  if (waiting.peek()?.name === name) waiting.value = null;
}

export function takeRequest(name: TargetName, key?: string): boolean {
  const request = waiting.peek();
  if (!request || request.name !== name || request.key !== key) return false;
  waiting.value = null;
  const hit = shownEntry(name, request.key);
  if (!hit || !request.from(hit.el.ownerDocument.activeElement)) return false;
  return focusNow(name, request.key);
}
