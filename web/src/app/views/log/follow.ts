import { useLayoutEffect, useRef } from "preact/hooks";

import { findOpen } from "#app/controllers/log-find.ts";

const END_SLACK_PX = 8;
const INPUT_WINDOW_MS = 500; // a scroll this soon after input is the visitor's

/** Stands off while Find is open, which scrolls to its matches itself. */
export function useFollowEnd({ get }: { get: () => HTMLElement | null }) {
  const isFollowing = useRef(true);

  useLayoutEffect(() => {
    const box = get();
    if (!box) return;

    // Only an upward scroll right after the visitor's own input leaves the end. The browser moves the box too: when a
    // banner comes and goes, a scroll event can read "up, and not at the end" with no visitor in it.
    let lastTop = box.scrollTop;
    let inputAt = -1e9;

    // dragging the scrollbar can outlast INPUT_WINDOW_MS
    let held = false;
    const touched = () => {
      inputAt = performance.now();
    };
    const press = () => {
      held = true;
    };
    const release = () => {
      held = false;
    };
    const onScroll = () => {
      const top = box.scrollTop;
      if (top + box.clientHeight >= box.scrollHeight - END_SLACK_PX) {
        isFollowing.current = true;
      } else if ((held || performance.now() - inputAt < INPUT_WINDOW_MS || findOpen.value) && top < lastTop - 0.5) {
        isFollowing.current = false;
      }
      lastTop = box.scrollTop;
    };

    box.addEventListener("scroll", onScroll, { passive: true });
    for (const t of ["wheel", "touchmove", "keydown"]) box.addEventListener(t, touched, { passive: true });
    box.addEventListener("pointerdown", press, { passive: true });
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);

    // the box changed size with no new text: a banner, the pane, a scrollbar
    const resized = new ResizeObserver(() => {
      if (isFollowing.current && !findOpen.value) box.scrollTop = box.scrollHeight;
    });
    resized.observe(box);

    return () => {
      box.removeEventListener("scroll", onScroll);
      for (const t of ["wheel", "touchmove", "keydown"]) box.removeEventListener(t, touched);
      box.removeEventListener("pointerdown", press);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      resized.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    const box = get();
    if (box && isFollowing.current && !findOpen.value) box.scrollTop = box.scrollHeight;
  });
}
