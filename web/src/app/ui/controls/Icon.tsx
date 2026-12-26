import type { ComponentChildren } from "preact";

type IconName =
  | "play"
  | "stop"
  | "down"
  | "right"
  | "more"
  | "plus"
  | "theme"
  | "graph"
  | "file"
  | "check"
  | "copy"
  | "warn"
  | "split"
  | "unsplit";

export const Icon = ({ name }: { name: IconName }) => <span class={`ico i-${name}`} aria-hidden="true" />;

export const isMac =
  /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "") ||
  /Mac OS X/.test(globalThis.navigator?.userAgent ?? "");

/** Leave it off a disabled button. Screen readers get the key from the button's aria-keyshortcuts. */
export const Key = ({ k, mod = false }: { k: string; mod?: boolean }) => (
  <span class="key" aria-hidden="true">
    {mod ? `${isMac ? "⌘" : "Ctrl"} ${k}` : k}
  </span>
);

export const modShortcut = (key: string) => `${isMac ? "Meta" : "Control"}+${key}`;

/** As wide as its widest label, so nothing moves when it changes. For a text that varies, add the widest it can be. */
export const Labels = ({ labels, at }: { labels: ComponentChildren[]; at: number }) => (
  <span class="labels">
    {labels.map((l, i) => (
      <span key={i} class="label" aria-hidden={i === at ? undefined : "true"}>
        {l}
      </span>
    ))}
  </span>
);
