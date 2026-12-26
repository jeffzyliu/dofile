// The phone's file switcher: the Editor view's title in the top bar, a menu of the open files.
import { baseName, tabLabels } from "#app/lib/files/tree.ts";

import { showPhone } from "#app/state/layout.ts";

import { activate, activeTab, askClose, save, tabs } from "#app/controllers/documents.ts";

import { Icon } from "#app/ui/controls/Icon.tsx";
import type { MenuItem } from "#app/ui/controls/Menu.tsx";
import { closeMenu, openMenu, openMenuState } from "#app/ui/controls/Menu.tsx";
import { UnsavedDot } from "#app/ui/controls/UnsavedDot.tsx";

const switcherItems = (): MenuItem[] => {
  const list = tabs.value;
  const labels = tabLabels(list.map((t) => t.path));
  const active = activeTab.value;
  return [
    {
      label: "Save",
      disabled: tabs.value.find((t) => t.path === active)?.kind !== "text", // as the toolbar's Save
      onSelect: () => {
        void save();
      },
    },
    "rule",

    // the tab list scrolls (many open files); Save above and Close below stay in reach
    {
      scroll: list.map(
        (t, i): MenuItem => ({
          label: (
            <span class="switch-item">
              {labels[i]}
              {t.dirty && <UnsavedDot />}
            </span>
          ),
          hint: t.path === active ? "open" : undefined,
          current: t.path === active,
          onSelect: () => {
            activate(t.path);
          },
        }),
      ),
    },
    ...(list.length ? ["rule" as const] : []),
    ...(active ? [{ label: `Close ${baseName(active)}`, onSelect: () => askClose(active) }] : []),
    {
      label: "Show all files",
      onSelect: () => {
        showPhone("files");
      },
    },
  ];
};

/** The phone's top bar title on the Editor view: the open file's name (or "Editor" with none) and ▾; a tap opens the
 *  menu. One button in every case, as wide as the title, so the top bar's boxes never move (e2e/shell.spec.ts). */
export function FileSwitcher() {
  const active = tabs.value.find((t) => t.path === activeTab.value);
  const label = active ? tabLabels(tabs.value.map((t) => t.path))[tabs.value.indexOf(active)] : "Editor";
  const open = openMenuState.value?.label === "Open files";
  return (
    <button
      type="button"
      class="file-switcher"
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={`${label}${active?.dirty ? ", unsaved changes" : ""}. Open files`}
      onClick={(e) =>
        open ? closeMenu() : openMenu({ label: "Open files", items: switcherItems, anchor: e.currentTarget })
      }
    >
      <span class="name">{label}</span>
      {active?.dirty && <span class="dot" aria-hidden="true" />}
      <Icon name="down" />
    </button>
  );
}
