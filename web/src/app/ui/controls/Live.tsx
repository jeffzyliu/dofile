import type { ComponentChildren, Ref } from "preact";

import { announce, holdToast, toast, toastError } from "#app/state/notices.ts";

import { Icon } from "./Icon.tsx";

export const LiveRegion = () => (
  <div class="visually-hidden" role="status" aria-live="polite">
    {announce.value}
  </div>
);

// aria-hidden, as the live region says the toast's words
export function ToastHost() {
  const text = toast.value;
  if (text === null) return null;
  return (
    <div class="toasts" aria-hidden="true">
      <div class="toast" onPointerEnter={() => holdToast(true)} onPointerLeave={() => holdToast(false)}>
        <Icon name={toastError.value ? "warn" : "check"} />
        {text}
      </div>
    </div>
  );
}

export interface BannerProps {
  kind?: "info" | "warn" | "error";
  children: ComponentChildren;
  actions?: ComponentChildren;
  focusable?: boolean;
  ref?: Ref<HTMLDivElement>;
}

export const Banner = ({ kind = "info", children, actions, focusable, ref }: BannerProps) => (
  <div ref={ref} class={`banner${kind === "info" ? "" : ` ${kind}`}`} tabIndex={focusable ? -1 : undefined}>
    {kind !== "info" && <Icon name="warn" />}
    <div>
      {children}
      {actions && <div class="actions">{actions}</div>}
    </div>
  </div>
);
