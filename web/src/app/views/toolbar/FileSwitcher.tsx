import { useRef } from "preact/hooks";

import { baseName, tabLabels } from "#app/lib/files/tree.ts";

import { showPhone } from "#app/state/layout.ts";

import { activate, activeTab, askClose, save, tabs } from "#app/controllers/documents.ts";

import { Icon } from "#app/ui/controls/Icon.tsx";
import type { MenuItem } from "#app/ui/controls/Menu.tsx";
import { closeMenu, isMenuOpenAt, openMenu } from "#app/ui/controls/Menu.tsx";
import { UnsavedDot } from "#app/ui/controls/UnsavedDot.tsx";

const switcherItems = (): MenuItem[] => {
  const list = tabs.value;
  const labels = tabLabels(list.map((t) => t.path));
  const active = activeTab.value;
  return [
    {
      label: "Save",
      disabled: tabs.value.find((t) => t.path === active)?.kind !== "text",
      onSelect: () => {
        void save();
      },
    },
    "rule",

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

/** One button in every case, as wide as the title, so the top bar never moves. */
export function FileSwitcher() {
  const active = tabs.value.find((t) => t.path === activeTab.value);
  const label = active ? tabLabels(tabs.value.map((t) => t.path))[tabs.value.indexOf(active)] : "Editor";
  const ref = useRef<HTMLButtonElement>(null);
  const open = isMenuOpenAt(ref.current);
  return (
    <button
      ref={ref}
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
