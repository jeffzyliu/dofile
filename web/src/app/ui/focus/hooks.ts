import { useLayoutEffect } from "preact/hooks";

import type { From, TargetName } from "#app/state/focus-targets.ts";
import { focusRequest, focusStable, fromNothing, register, takeRequest } from "#app/state/focus-targets.ts";

import type { Get } from "#app/ui/dom/element.ts";
import { useElement } from "#app/ui/dom/element.ts";

/** The request ends when `asked` turns true, whether or not `from` let the focus move. */
export function useFocusRequest<T extends HTMLElement = HTMLElement>({
  asked,
  end,
  from = fromNothing,
  get,
}: {
  asked: boolean;
  end: () => void;
  from?: From;
  get?: Get<T>;
}) {
  const { ref, el } = useElement(get);
  useLayoutEffect(() => {
    if (!asked) return;
    end();
    const target = el();
    if (target && from(target.ownerDocument.activeElement)) target.focus();
  }, [asked]);
  return ref;
}

export function useFocusTarget<T extends HTMLElement = HTMLElement>(
  name: TargetName,
  { get, key, focus }: { get?: Get<T>; key?: string; focus?: (el: HTMLElement) => void } = {},
) {
  const { ref, el } = useElement(get);
  useLayoutEffect(() => register(name, { get: el, key, focus }), [name, key]);
  const asked = focusRequest.value;
  useLayoutEffect(() => {
    takeRequest(name, key);
  }, [asked]);
  return ref;
}

export function useFocusOnMount<T extends HTMLElement = HTMLElement>({ get }: { get?: Get<T> } = {}) {
  const { ref, el } = useElement(get);
  // a layout effect, so that useFocusOnLeave, which waits a microtask, finds the focus taken
  useLayoutEffect(() => el()?.focus(), []);
  return ref;
}

export function useFocusOnLeave<T extends HTMLElement = HTMLElement>({ get }: { get?: Get<T> } = {}) {
  const { ref, el: read } = useElement(get);
  // Not useEffect: Preact runs that cleanup once the nodes are gone and the focus is already on <body>.
  useLayoutEffect(() => {
    const el = read();
    return () => {
      if (!el?.contains(el.ownerDocument.activeElement)) return;
      const doc = el.ownerDocument;
      // a banner or dialog that replaces this one takes the focus within the same microtask
      queueMicrotask(() => {
        if (!doc.activeElement || doc.activeElement === doc.body) focusStable();
      });
    };
  }, []);
  return ref;
}
