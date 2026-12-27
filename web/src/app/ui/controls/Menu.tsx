import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import { letterKey, roveKey } from "#app/ui/focus/keys.ts";

// a function is called at each render of the open menu, so its items follow the signals it reads
type Items = MenuItem[] | (() => MenuItem[]);
type Leaf = Exclude<MenuItem, "rule" | { scroll: MenuItem[] }>;

const Hint = ({ item }: { item: { hint?: ComponentChildren; hintIsKey?: boolean } }) => (
  <span class={item.hintIsKey ? "aside key-hint" : "aside"}>{item.hint}</span>
);

interface Open {
  label: string;
  items: Items;
  anchor: HTMLElement | null;
  point?: { x: number; y: number };
  restore: HTMLElement | null;
  focus: "first" | "last";
}

const hasPopover = typeof HTMLElement !== "undefined" && "showPopover" in HTMLElement.prototype;

function MenuEntry({
  item,
  active,
  placed,
  onFocus,
  onPick,
}: {
  item: Leaf;
  active: boolean;
  placed: boolean;
  onFocus: () => void;
  onPick: (item: Leaf, el: HTMLElement) => void;
}) {
  const el = useRef<HTMLElement | null>(null);

  const grab = (node: HTMLElement | null) => {
    el.current = node;
  };

  useLayoutEffect(() => {
    if (placed && item.current) el.current?.scrollIntoView({ block: "nearest" });
  }, [placed]);

  useLayoutEffect(() => {
    if (placed && active) el.current?.focus();
  }, [placed, active]);

  return item.href ? (
    <a
      ref={grab}
      role="menuitem"
      tabIndex={-1}
      href={item.href}
      target="_blank"
      rel="noopener"
      class={item.danger ? "danger" : undefined}
      onFocus={onFocus}
      onClick={() => closeMenu({ restoreFocus: false })}
    >
      {item.label}
      {item.hint && <Hint item={item} />}
    </a>
  ) : (
    <button
      ref={grab}
      type="button"
      {...(item.checked === undefined
        ? { role: "menuitem" }
        : { role: "menuitemcheckbox", "aria-checked": item.checked })}
      tabIndex={-1}
      class={item.danger ? "danger" : undefined}
      aria-disabled={item.disabled || undefined}
      aria-current={item.current || undefined}
      onFocus={onFocus}
      onClick={(e) => onPick(item, e.currentTarget)}
    >
      {item.label}
      {item.hint && <Hint item={item} />}
      {item.checked !== undefined && <span class="switch" aria-hidden="true" />}
    </button>
  );
}

export type MenuItem =
  | "rule"
  | { scroll: MenuItem[] }
  | {
      label: ComponentChildren;
      onSelect?: () => void;
      href?: string; // opens in a new tab: leaving the editor would end the engine
      hint?: ComponentChildren;
      hintIsKey?: boolean; // hidden on a phone, but kept in the item's name
      danger?: boolean;
      disabled?: boolean;
      keepOpen?: boolean;
      checked?: boolean;
      current?: boolean; // the menu opens scrolled to it
    };

export const openMenuState = signal<Open | null>(null);

export function openMenu({
  label,
  items,
  anchor = null,
  point,
  restore,
  focus = "first",
}: {
  label: string;
  items: Items;
  anchor?: HTMLElement | null;
  point?: { x: number; y: number };
  restore?: HTMLElement | null;
  focus?: "first" | "last";
}) {
  openMenuState.value = { label, items, anchor, point, restore: restore ?? anchor, focus };
}

export function closeMenu({ restoreFocus = true }: { restoreFocus?: boolean } = {}) {
  const m = openMenuState.value;
  if (!m) return;
  openMenuState.value = null;
  if (restoreFocus && m.restore?.isConnected) m.restore.focus();
}

export function isMenuOpenAt(anchor: HTMLElement | null): boolean {
  const open = openMenuState.value?.anchor;
  return open != null && open === anchor;
}

export function MenuButton({
  label,
  items,
  class: cls = "btn quiet icon",
  children,
  ref: given,
}: {
  label: string;
  items: Items;
  class?: string;
  children: ComponentChildren;
  ref?: { current: HTMLButtonElement | null };
}) {
  const own = useRef<HTMLButtonElement>(null);
  const ref = given ?? own;
  const open = isMenuOpenAt(ref.current);
  const show = (focus: "first" | "last") => openMenu({ label, items, anchor: ref.current, focus });

  return (
    <button
      ref={ref}
      type="button"
      class={cls}
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={() => (open ? closeMenu() : show("first"))}
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          show(e.key === "ArrowDown" ? "first" : "last");
        }
      }}
    >
      {children}
    </button>
  );
}

export function MenuHost() {
  const m = openMenuState.value;
  const ref = useRef<HTMLDivElement>(null);

  // the menu that is in its place: only then may an item take the focus
  const [placed, setPlaced] = useState<Open | null>(null);

  const [focused, setFocused] = useState<{ menu: Open; place: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!m || !el) return;
    if (hasPopover && !el.matches(":popover-open")) el.showPopover();

    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const pad = 8;
    const r = m.anchor?.getBoundingClientRect();
    let x = r ? r.left : (m.point?.x ?? 0);
    let y = r ? r.bottom + 4 : (m.point?.y ?? 0);
    if (x + w > innerWidth - pad) x = Math.max(pad, (r ? r.right : x) - w);
    if (y + h > innerHeight - pad) y = Math.max(pad, (r ? r.top - 4 : y) - h);
    Object.assign(el.style, { left: `${x}px`, top: `${y}px` });

    setPlaced(m);

    const outside = (e: PointerEvent) => {
      if (!el.contains(e.target as Node) && !m.anchor?.contains(e.target as Node)) closeMenu({ restoreFocus: false });
    };
    const away = () => closeMenu({ restoreFocus: false });

    document.addEventListener("pointerdown", outside, true);
    addEventListener("resize", away);
    addEventListener("blur", away);

    return () => {
      document.removeEventListener("pointerdown", outside, true);
      removeEventListener("resize", away);
      removeEventListener("blur", away);
      if (hasPopover && el.matches(":popover-open")) el.hidePopover();
    };
  }, [m]);

  if (!m) return null;
  const items = typeof m.items === "function" ? m.items() : m.items;

  const places = new Map<Leaf, number>();

  const addPlaces = (list: MenuItem[]) => {
    for (const item of list)
      if (typeof item === "object" && "scroll" in item) {
        addPlaces(item.scroll);
      } else if (item !== "rule") {
        places.set(item, places.size);
      }
  };

  addPlaces(items);

  const enabledItems = [...places].filter(([item]) => !item.disabled);
  const enabledPlaces = enabledItems.map(([, place]) => place);
  const enabledNames = enabledItems.map(([item]) => (typeof item.label === "string" ? item.label : ""));

  // a place among all the items, so it holds when another item turns enabled or disabled
  const focusPlace =
    focused?.menu === m ? focused.place : ((m.focus === "last" ? enabledPlaces.at(-1) : enabledPlaces[0]) ?? -1);

  const onKeyDown = (e: KeyboardEvent) => {
    // a click can focus a disabled item: Down then goes to the first enabled one after it, Up to the last before it
    const enabledBefore = enabledPlaces.filter((place) => place < focusPlace).length;
    const enabledIndex =
      enabledPlaces.includes(focusPlace) || e.key !== "ArrowDown" ? enabledBefore : enabledBefore - 1;
    const next =
      roveKey(e, enabledIndex, enabledPlaces.length, { axis: "y", wrap: true }) ??
      letterKey(e, enabledIndex, enabledNames);

    if (next !== null) {
      e.preventDefault();
      setFocused({ menu: m, place: enabledPlaces[next] });
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
    } else if (e.key === "Tab") {
      // the focus goes back to the trigger first, and the browser's Tab moves on from there
      closeMenu();
    }
  };

  const pick = (item: Leaf, el: HTMLElement) => {
    if (item.disabled) return;

    if (item.keepOpen) {
      // a tap does not focus a button in Safari
      el.focus();
      item.onSelect?.();
      return;
    }

    // closed first, so that a dialog this opens gives the focus back to the trigger
    closeMenu();
    item.onSelect?.();
  };

  const renderItem = (item: MenuItem, i: number): ComponentChildren =>
    typeof item === "object" && "scroll" in item ? (
      <div key={i} class="menu-scroll">
        {item.scroll.map(renderItem)}
      </div>
    ) : item === "rule" ? (
      <hr key={i} />
    ) : (
      <MenuEntry
        key={i}
        item={item}
        active={places.get(item) === focusPlace}
        placed={placed === m}
        onFocus={() => {
          const place = places.get(item);
          if (place !== undefined && place !== focusPlace) setFocused({ menu: m, place });
        }}
        onPick={pick}
      />
    );

  return (
    <div
      ref={ref}
      class="menu floating"
      role="menu"
      aria-label={m.label}
      popover={hasPopover ? "manual" : undefined}
      onKeyDown={onKeyDown}
    >
      {items.map(renderItem)}
    </div>
  );
}
