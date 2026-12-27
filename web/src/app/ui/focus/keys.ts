export const isHeldEnter = (e: { key: string; repeat: boolean }): boolean => e.repeat && e.key === "Enter";

/**
 * A button keeps its node and its focus while it goes from "Start engine" to "Run", so a held Enter would click it
 * again and again, and start a run nobody asked for.
 */
export const ignoreHeldEnter = (e: { key: string; repeat: boolean; preventDefault(): void }): void => {
  if (isHeldEnter(e)) e.preventDefault();
};

export type RoveAxis = "x" | "y" | "both";

/** null: not a key for this widget. One with a modifier is left alone, as Alt+Left is the browser's Back. */
export function roveKey(
  e: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean },
  at: number, // -1 for none
  count: number,
  { axis, wrap }: { axis: RoveAxis; wrap: boolean },
): number | null {
  if (e.altKey || e.ctrlKey || e.metaKey || count < 1) return null;
  const across = axis !== "y";
  const down = axis !== "x";
  let to: number;
  if (e.key === "Home") {
    to = 0;
  } else if (e.key === "End") {
    to = count - 1;
  } else if ((across && e.key === "ArrowRight") || (down && e.key === "ArrowDown")) {
    to = at + 1;
  } else if ((across && e.key === "ArrowLeft") || (down && e.key === "ArrowUp")) {
    to = at - 1;
  } else {
    return null;
  }
  return wrap ? ((to % count) + count) % count : Math.min(Math.max(to, 0), count - 1);
}

/** The next name after `at` that starts with the typed letter, around the end; null: no letter, or no such name. */
export function letterKey(
  e: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean },
  at: number, // -1 for none
  names: readonly string[],
): number | null {
  if (e.altKey || e.ctrlKey || e.metaKey || e.key.length !== 1 || e.key === " ") return null;
  const letter = e.key.toLowerCase();
  for (let step = 1; step <= names.length; step++) {
    const i = (at + step) % names.length;
    if (names[i].toLowerCase().startsWith(letter)) return i;
  }
  return null;
}
