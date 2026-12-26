import type { ReadonlySignal } from "@preact/signals-core";
import { signal } from "@preact/signals-core";

import type { Banner, Dialog, DialogName } from "#app/types.ts";

const toastText = signal<string | null>(null);
const bannerList = signal<Banner[]>([]);
const toastIsError = signal(false);
const announced = signal("");
const openedDialog = signal<Dialog>(null);

const SAY_WINDOW_MS = 50;
const saying: string[] = [];
const toastTimer: { id?: ReturnType<typeof setTimeout> } = {};

const sameBanner = (a: Banner, b: Banner) =>
  a.b === b.b && ("path" in a ? a.path : null) === ("path" in b ? b.path : null);

export const toast: ReadonlySignal<string | null> = toastText;
export const toastError: ReadonlySignal<boolean> = toastIsError;
export const dialog: ReadonlySignal<Dialog> = openedDialog;
export function openDialog(d: NonNullable<Dialog>) {
  openedDialog.value = d;
}
/** With `own`, closes only that dialog: another may have replaced it meanwhile. */
export function closeDialog(own?: DialogName | NonNullable<Dialog>): boolean {
  const open = openedDialog.peek();
  if (open === null) return false;
  if (own !== undefined && (typeof own === "string" ? open.d !== own : open !== own)) return false;
  openedDialog.value = null;
  return true;
}
export const banners: ReadonlySignal<Banner[]> = bannerList;
export const announce: ReadonlySignal<string> = announced;
/**
 * What is said within 50 ms goes out as one text: a new text cuts a polite one short, so of two in the same tick a
 * screen reader would lose the first.
 */
export function say(text: string) {
  if (saying.at(-1) === text) return;
  saying.push(text);
  if (saying.length > 1) return;
  // a screen reader hears a change; the empty step makes a repeat a change
  announced.value = "";
  setTimeout(() => {
    announced.value = saying.splice(0).join(". ");
  }, SAY_WINDOW_MS);
}
export const TOAST_MIN_MS = 4000;
export const TOAST_ERROR_MIN_MS = 6000;
export const TOAST_MAX_MS = 10_000;
export const TOAST_MS_PER_CHAR = 60;
export const toastMs = (text: string, error = false) =>
  Math.min(TOAST_MAX_MS, Math.max(error ? TOAST_ERROR_MIN_MS : TOAST_MIN_MS, text.length * TOAST_MS_PER_CHAR));
export function showToast(text: string, kind?: "error") {
  toastText.value = text;
  toastIsError.value = kind === "error";
  say(text);
  holdToast(false);
}
export function holdToast(hold: boolean) {
  clearTimeout(toastTimer.id);
  if (!hold && toastText.value !== null) {
    toastTimer.id = setTimeout(
      () => {
        toastText.value = null;
      },
      toastMs(toastText.value ?? "", toastIsError.value),
    );
  }
}

export function addBanner(b: Banner) {
  bannerList.value = [...bannerList.value.filter((x) => !sameBanner(x, b)), b];
}
export function dismiss(b: Banner) {
  bannerList.value = bannerList.value.filter((x) => !sameBanner(x, b));
}
