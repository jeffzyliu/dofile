// The download dialog's times re-render on this timer; the run's and the Break's times use state/clock.ts's `now`.
// The machine has no clock (its events carry the time); a view may read Date.now().
import { useEffect, useState } from "preact/hooks";

const REFRESH_MS = 250;

/** The time now in ms, updated every REFRESH_MS while the component is shown (`on` false: not updated). */
export function useNow(on = true): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), REFRESH_MS);
    return () => clearInterval(id);
  }, [on]);
  return now;
}
