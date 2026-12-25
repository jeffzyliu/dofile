// The page's top bar: the desktop's toolbar, and the phone's title, ⋯ and Run.

import { takesReset } from "#app/lib/engine/predicates.ts";

import { engine } from "#app/state/engine.ts";
import { hasFiles } from "#app/state/files.ts";
import { isPhone, phoneView, toggleWrap, wrap } from "#app/state/layout.ts";
import { cycleTheme, THEME_ARIA, THEME_LABEL, theme } from "#app/state/theme.ts";

import { downloadAll } from "#app/controllers/files.ts";
import { askReset } from "#app/controllers/reset.ts";

import { Icon } from "#app/ui/controls/Icon.tsx";
import type { MenuItem } from "#app/ui/controls/Menu.tsx";
import { MenuButton } from "#app/ui/controls/Menu.tsx";
import { useFocusTarget } from "#app/ui/focus/hooks.ts";

import { ABOUT, COMMANDS_URL, LANDING_URL } from "#app/env.ts";

import { FileSwitcher } from "./FileSwitcher.tsx";
import { PhoneRun, RunControls } from "./RunControls.tsx";

/** Wrap lines leaves the menu open, so the visitor sees it flip. */
const wrapItem = (): MenuItem => ({ label: "Wrap lines", checked: wrap.value, onSelect: toggleWrap, keepOpen: true });

const moreItems = (): MenuItem[] => [
  {
    label: "Download all (.zip)",
    disabled: !hasFiles.value,
    onSelect: () => {
      void downloadAll();
    },
  },
  wrapItem(), // no "Clear log": the Log head has it (on a phone, the strip's "Log ⋯")
  { label: "Reset the engine…", danger: true, disabled: !takesReset(engine.value), onSelect: askReset },
  "rule",
  { label: "Commands", href: COMMANDS_URL },
  { label: "About dofile", hint: ABOUT.dofile, href: LANDING_URL },
];

/** The phone hides the Files and Log heads: their actions are the phone strip's "Files ⋯" and "Log ⋯" buttons. */
const phoneMoreItems = (): MenuItem[] => [
  {
    label: (
      <span>
        Theme: <Icon name="theme" /> {THEME_LABEL[theme.value]}
      </span>
    ),
    onSelect: cycleTheme,
    keepOpen: true,
  },
  wrapItem(),
  { label: "Reset the engine…", danger: true, disabled: !takesReset(engine.value), onSelect: askReset },
  "rule",
  { label: "Commands", href: COMMANDS_URL },
  { label: "About dofile", hint: ABOUT.dofile, href: LANDING_URL },
];

/** The "More actions" button of the desktop toolbar and the phone's top bar: the registry's `more-actions` target. */
function MoreActions({ items }: { items: () => MenuItem[] }) {
  const button = useFocusTarget<HTMLButtonElement>("more-actions");
  return (
    <MenuButton label="More actions" items={items} ref={button}>
      <Icon name="more" />
    </MenuButton>
  );
}

const DesktopBar = () => (
  <header class="toolbar">
    <h1 class="visually-hidden">dofile editor</h1>
    <a class="wordmark" href={LANDING_URL}>
      do<span>file</span>
    </a>
    <RunControls />
    <span class="spacer" />
    <button type="button" class="theme" aria-label={THEME_ARIA[theme.value]} onClick={cycleTheme}>
      <Icon name="theme" />
      <span class="theme-word">{THEME_LABEL[theme.value]}</span>
    </button>
    <MoreActions items={moreItems} />
  </header>
);

const VIEW_TITLE = { files: "Files", log: "Log", data: "Data", results: "Results" } as const;

const PhoneBar = () => (
  <header class="toolbar topbar">
    <h1 class="title">{phoneView.value === "editor" ? <FileSwitcher /> : VIEW_TITLE[phoneView.value]}</h1>
    <MoreActions items={phoneMoreItems} />
    <PhoneRun />
  </header>
);

export const Toolbar = () => (isPhone.value ? <PhoneBar /> : <DesktopBar />);
