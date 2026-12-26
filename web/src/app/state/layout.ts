import type { ReadonlySignal } from "@preact/signals-core";
import { computed, signal } from "@preact/signals-core";

import type { Layout, OutputTab, PhoneView } from "#app/types.ts";

import { saved } from "./saved.ts";

const shownPhoneView = signal<PhoneView>("editor");
const shownLayout = signal<Layout>("desktop");

const isSplit = signal(saved.get("dofile.split") !== "0");
const shownOutputTab = signal<OutputTab>(isSplit.value ? "graph" : "log");
const isWrapped = signal(saved.get("dofile.wrap") === "1");

export const split: ReadonlySignal<boolean> = isSplit;
export const outputTab: ReadonlySignal<OutputTab> = shownOutputTab;
export function showOutputTab(tab: OutputTab) {
  shownOutputTab.value = tab;
}
export const phoneView: ReadonlySignal<PhoneView> = shownPhoneView;
export function showPhone(view: PhoneView) {
  shownPhoneView.value = view;
}
export const layout: ReadonlySignal<Layout> = shownLayout;
export function setLayout(l: Layout) {
  shownLayout.value = l;
}
export const isPhone = computed(() => layout.value === "phone");
export const wrap: ReadonlySignal<boolean> = isWrapped;

export function toggleWrap() {
  isWrapped.value = !wrap.value;
  saved.set("dofile.wrap", wrap.value ? "1" : null);
}

export function setSplit(on: boolean) {
  isSplit.value = on;
  saved.set("dofile.split", on ? null : "0");
  if (on && outputTab.value === "log") showOutputTab("graph");
  if (!on) showOutputTab("log");
}
