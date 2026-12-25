import type { ComponentChildren } from "preact";

import type { PhoneView } from "#app/types.ts";

import { isPhone, phoneView } from "#app/state/layout.ts";

import { tabpanelProps } from "./Tablist.tsx";

interface PaneProps {
  view: PhoneView;
  class: string;
  label: string;
  children: ComponentChildren;
  id?: string;
  tabIndex?: number;
  onKeyDown?: (e: KeyboardEvent) => void;
}

/** On a phone a pane is also one of the Views tablist's panels, hidden while another view is selected. */
export function Pane({ view, class: cls, label, children, ...rest }: PaneProps) {
  const phone = isPhone.value;
  const panel = phone ? tabpanelProps("views", view) : {};
  const hidden = phone && phoneView.value !== view;
  return (
    <section class={`pane ${cls}`} aria-label={label} {...rest} {...panel} hidden={hidden}>
      {children}
    </section>
  );
}
