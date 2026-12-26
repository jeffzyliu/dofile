import { useCallback, useRef } from "preact/hooks";

/** `own` is the element with the hook's ref, null before mount. */
export type Get<T extends HTMLElement = HTMLElement> = (own: T | null) => HTMLElement | null;

/** Call `el` in a layout effect or an event handler, never while rendering: the ref is not filled in yet. */
export function useElement<T extends HTMLElement>(get?: Get<T>) {
  const ref = useRef<T>(null);
  const latest = useRef(get);
  latest.current = get;
  const el = useCallback(() => (latest.current ? latest.current(ref.current) : ref.current), []);
  return { ref, el };
}
