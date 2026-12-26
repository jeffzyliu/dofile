import type { ReadonlySignal } from "@preact/signals-core";
import { computed, signal } from "@preact/signals-core";

import type { Layout, OutputTab, PhoneView } from "#app/types.ts";

import { saved } from "./saved.ts";

const shownPhoneView = signal<PhoneView>("editor");
const shownLayout = signal<Layout>("desktop");

export const split = signal(saved.get("dofile.split") !== "0");
export const outputTab = signal<OutputTab>(split.value ? "graph" : "log"); // "log" only unsplit
export const phoneView: ReadonlySignal<PhoneView> = shownPhoneView;
export function showPhone(view: PhoneView) {
  shownPhoneView.value = view;
}
export const layout: ReadonlySignal<Layout> = shownLayout;
export function setLayout(l: Layout) {
  shownLayout.value = l;
}
export const isPhone = computed(() => layout.value === "phone");
export const wrap = signal(saved.get("dofile.wrap") === "1");

export function toggleWrap() {
  wrap.value = !wrap.value;
  saved.set("dofile.wrap", wrap.value ? "1" : null);
}

export function setSplit(on: boolean) {
  split.value = on;
  saved.set("dofile.split", on ? null : "0");
  if (on && outputTab.value === "log") outputTab.value = "graph";
  if (!on) outputTab.value = "log";
}
