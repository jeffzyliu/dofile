import { signal } from "@preact/signals-core";

import { ask, fromAnywhere } from "#app/state/focus-targets.ts";
import { isPhone, outputTab, split } from "#app/state/layout.ts";

let returnTo: HTMLElement | null = null;

export const findOpen = signal(false);
export const findText = signal("");
export const findAt = signal(0);
export const findReturn = () => returnTo;
export function openFind(from: HTMLElement | null) {
  // the phone's menu passes null: it has given the focus back to its ⋯ button
  returnTo = from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  if (!isPhone.value && !split.value && outputTab.value !== "log") outputTab.value = "log";
  findOpen.value = true;
  ask("find-field", { from: fromAnywhere });
}

export function matches(line: string, query: string): [number, number][] {
  if (!query) return [];
  const out: [number, number][] = [];
  const hay = line.toLowerCase();
  const needle = query.toLowerCase();
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length))
    out.push([i, i + needle.length]);
  return out;
}
