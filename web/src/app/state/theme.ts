// index.html sets the saved theme before the first paint, so a dark page does not flash light.

import type { ReadonlySignal } from "@preact/signals-core";
import { computed, effect, signal } from "@preact/signals-core";

import type { Theme } from "#app/types.ts";

import { saved } from "./saved.ts";

const asTheme = (v: string | null): Theme => (v === "light" || v === "dark" ? v : "system");
const chosen = signal<Theme>(asTheme(saved.get("dofile.theme")));
const darkQuery = globalThis.matchMedia?.("(prefers-color-scheme: dark)");
const systemDark = signal(Boolean(darkQuery?.matches));

export const theme: ReadonlySignal<Theme> = chosen;
export function setTheme(t: Theme) {
  chosen.value = t;
}
export const resolvedTheme = computed(() =>
  theme.value === "system" ? (systemDark.value ? "dark" : "light") : theme.value,
);

export const THEME_NEXT: Record<Theme, Theme> = { system: "light", light: "dark", dark: "system" };
export const THEME_LABEL: Record<Theme, string> = { system: "System", light: "Light", dark: "Dark" };
export const THEME_ARIA: Record<Theme, string> = {
  system: "Theme: follows the system. Press for light, then dark.",
  light: "Theme: light. Press for dark, then to follow the system.",
  dark: "Theme: dark. Press to follow the system, then light.",
};

export function cycleTheme() {
  setTheme(THEME_NEXT[theme.value]);
}

export function startTheme(root = globalThis.document?.documentElement): () => void {
  const followSystem = () => {
    systemDark.value = Boolean(darkQuery?.matches);
  };
  followSystem();
  darkQuery?.addEventListener("change", followSystem);

  const stopEffect = effect(() => {
    const t = theme.value;
    if (root) {
      if (t === "system") delete root.dataset.theme;
      else root.dataset.theme = t;
    }
    saved.set("dofile.theme", t === "system" ? null : t);
  });

  return () => {
    stopEffect();
    darkQuery?.removeEventListener("change", followSystem);
  };
}
