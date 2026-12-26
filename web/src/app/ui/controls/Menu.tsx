// Menus: one open at a time, drawn by <MenuHost /> in the top layer (the popover API where the
// browser has it) at the trigger's place. docs/design/SPEC.md, section 3.10.

import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import { roveKey } from "#app/ui/focus/keys.ts";

/** A function is called at each render of the open menu, so the signals it reads keep the items current. */
type Items = MenuItem[] | (() => MenuItem[]);
type Leaf = Exclude<MenuItem, "rule" | { scroll: MenuItem[] }>;

/** An item's hint; one that names a key (`hintIsKey`: "F2") has the class key-hint, which a phone hides from sight as
 *  it hides the key chips (app.css); it stays in the item's accessible name. */
const Hint = ({ item }: { item: { hint?: ComponentChildren; hintIsKey?: boolean } }) => (
  <span class={item.hintIsKey ? "aside key-hint" : "aside"}>{item.hint}</span>
);

interface Open {
  label: string;
  items: Items;
  anchor: HTMLElement | null; // the trigger: the menu goes under it, and it gets aria-expanded
  point?: { x: number; y: number }; // or a point (a right click)
  restore: HTMLElement | null; // focus goes back here when the menu closes with Esc
  focus: "first" | "last";
}

const hasPopover = typeof HTMLElement !== "undefined" && "showPopover" in HTMLElement.prototype;

/** One item. The active one takes the focus when the menu is in place (and each time it becomes the active one); the
 *  current one (`current`) is scrolled into view then, in the scroll box that holds it. */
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
  // a run of items in a scrolling box (`.menu-scroll`: at most 60% of the window's height, always room left for the
  // items around it); the arrow keys still walk the scrolled ones
  | { scroll: MenuItem[] }
  | {
      label: ComponentChildren;
      onSelect?: () => void;
      // a link instead of an action (opens in a new tab: leaving the editor would end the engine)
      href?: string;
      hint?: ComponentChildren; // at the right: a key ("F2") or a value (the version)
      // the hint names a key: hidden from sight on a phone (class key-hint), kept in the item's name
      hintIsKey?: boolean;
      danger?: boolean;
      disabled?: boolean;
      keepOpen?: boolean; // picking it leaves the menu open
      // a switch: role="menuitemcheckbox", aria-checked, a track and knob at the right
      checked?: boolean;
      // the open file in a list of files: the menu scrolls it into view when it opens
      current?: boolean;
    };

export const openMenuState = signal<Open | null>(null);

/** Open a menu under `anchor` (its trigger, which gets aria-expanded) or at `point` (Shift+F10, the menu key, a
 *  right click). A picked item closes the menu, with the focus back on `restore` (default `anchor`), before its
 *  onSelect runs, so a dialog it opens returns the focus there too. */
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

/** Close the open menu; `restoreFocus` gives the focus back to its trigger (Esc, a pick, Tab), not on a click
 *  outside. */
export function closeMenu({ restoreFocus = true }: { restoreFocus?: boolean } = {}) {
  const m = openMenuState.value;
  if (!m) return;
  openMenuState.value = null;
  if (restoreFocus && m.restore?.isConnected) m.restore.focus();
}

/** A button that opens a menu (openMenu) and keeps its own place as the anchor. */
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
  // the owner's, for a focus request of its own (Preact passes `ref` on)
  ref?: { current: HTMLButtonElement | null };
}) {
  const own = useRef<HTMLButtonElement>(null);
  const ref = given ?? own;
  const open = openMenuState.value?.anchor != null && openMenuState.value.anchor === ref.current;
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

/** The menu owns which item is the active one (`nav`: an index among the items that are not disabled, in drawn order,
 *  scroll groups included); the active item takes the focus from its own render (MenuEntry), once the menu is shown and
 *  in its place. */
export function MenuHost() {
  const m = openMenuState.value;
  const ref = useRef<HTMLDivElement>(null);

  // the menu that is shown and in its place: its items may take the focus
  const [placed, setPlaced] = useState<Open | null>(null);

  // the active item of a menu; none yet: its `focus`
  const [nav, setNav] = useState<{ of: Open; at: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!m || !el) return;
    if (hasPopover && !el.matches(":popover-open")) el.showPopover();

    // place it under the trigger (or at the point), inside the window
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const pad = 8;
    const r = m.anchor?.getBoundingClientRect();
    let x = r ? r.left : (m.point?.x ?? 0);
    let y = r ? r.bottom + 4 : (m.point?.y ?? 0);
    if (x + w > innerWidth - pad) x = Math.max(pad, (r ? r.right : x) - w);
    if (y + h > innerHeight - pad) y = Math.max(pad, (r ? r.top - 4 : y) - h);
    Object.assign(el.style, { left: `${x}px`, top: `${y}px` });

    // the active item takes the focus (and a current one is scrolled into view) when it is drawn again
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

  // every item, the disabled ones too, in the order they are drawn
  const order = new Map<Leaf, number>();

  const number = (list: MenuItem[]) => {
    for (const item of list)
      if (typeof item === "object" && "scroll" in item) number(item.scroll);
      else if (item !== "rule") order.set(item, order.size);
  };

  number(items);

  // the ones the arrow keys stop at
  const on = [...order].flatMap(([item, n]) => (item.disabled ? [] : [n]));

  // The active item is a position among all the items: another item turning enabled or disabled leaves it where it is
  const at = nav?.of === m ? nav.at : ((m.focus === "last" ? on.at(-1) : on[0]) ?? -1);

  const onKeyDown = (e: KeyboardEvent) => {
    // The active item may be a disabled one a click focused: Down goes to the first enabled item after it, Up to the
    // last before it
    const before = on.filter((n) => n < at).length;
    const place = on.includes(at) || e.key !== "ArrowDown" ? before : before - 1;
    const next = roveKey(e, place, on.length, { axis: "y", wrap: true });

    if (next !== null) {
      e.preventDefault();
      setNav({ of: m, at: on[next] });
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
    } else if (e.key === "Tab") {
      // focus back on the trigger first, then the browser's Tab moves on from it
      closeMenu();
    }
  };

  const pick = (item: Leaf, el: HTMLElement) => {
    if (item.disabled) return;

    if (item.keepOpen) {
      // a tap does not focus a button in Safari (docs/web-page-flows.md, section 1): keep it on the item
      el.focus();
      item.onSelect?.();
      return;
    }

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
        active={order.get(item) === at}
        placed={placed === m}
        onFocus={() => {
          const n = order.get(item);
          // any item, a disabled one a click focused too
          if (n !== undefined && n !== at) setNav({ of: m, at: n });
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
