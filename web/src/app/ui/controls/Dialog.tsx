import type { ComponentChildren } from "preact";
import { useId, useLayoutEffect, useRef } from "preact/hooks";

import { isHeldEnter } from "#app/ui/focus/keys.ts";
import { useModalTrap } from "#app/ui/focus/modal-trap.ts";

// The Enter that opened the dialog may still be held down: its repeats must not press the button that has the focus.
const heldEnter = (e: KeyboardEvent) => {
  if (isHeldEnter(e)) e.preventDefault();
};

/** The focus starts on the button marked `data-autofocus` (mark the safe one), else on the first. */
interface DialogProps {
  title: ComponentChildren;
  children?: ComponentChildren;
  actions?: ComponentChildren; // the primary one last
  role?: "dialog" | "alertdialog";
  onCancel?: () => void; // Esc; without it the dialog must be answered
  describedBy?: string;
}

export function Dialog({ title, children, actions, role = "dialog", onCancel, describedBy }: DialogProps) {
  const titleId = useId();
  const closing = useRef(false);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;

  // set before the trap's cleanup closes the dialog: the close event that follows is not an answer
  useLayoutEffect(
    () => () => {
      closing.current = true;
    },
    [],
  );

  const ref = useModalTrap<HTMLDialogElement>({
    first: (d) =>
      d.querySelector<HTMLElement>("[data-autofocus]") ??
      d.querySelector<HTMLElement>("button:not([disabled]), [href], input"),
  });

  const onCancelEvent = (e: Event) => {
    e.preventDefault();
    cancel.current?.();
  };

  // a browser may close the dialog anyway (Chrome lets a second Esc through): one that must be answered opens again
  const onClose = () => {
    if (closing.current) return;
    const d = ref.current;
    if (cancel.current) {
      cancel.current();
    } else if (d?.isConnected && !d.open) {
      d.showModal();
    }
  };

  return (
    <dialog
      ref={ref}
      class="dialog"
      role={role === "alertdialog" ? "alertdialog" : undefined}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      onCancel={onCancelEvent}
      onClose={onClose}
      onKeyDown={heldEnter}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
      {actions && <div class="actions">{actions}</div>}
    </dialog>
  );
}
