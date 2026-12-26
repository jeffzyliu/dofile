// The phone check's eyes: a script the check's own server (server.ts) puts first in the editor's page. It runs what
// check.ts sends and answers with the result, and it keeps what a look from outside would miss between two questions:
// where the last tap landed, every toast, every wording of the strip, when the visible area last changed.
// `agent` runs in the page: server.ts sends its source, so it may use nothing from outside itself.

export interface Tap {
  /** The element under the finger, and the engine's state at that moment. */
  target: Element;
  engine: string | undefined;
  x: number;
  y: number;
}

declare global {
  interface Window {
    __phone: {
      tap: Tap | null;
      toasts: string[];
      strips: string[];
      /** performance.now() when the visible area last changed. */
      viewportAt: number;
      /** The one element on show that matches; with `like`, whose aria-label or whole text matches that pattern. */
      find(selector: string, like?: string): HTMLElement | null;
    };
  }
}

export function agent() {
  const words = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();

  window.__phone = {
    tap: null,
    toasts: [],
    strips: [],
    viewportAt: 0,
    find(selector, like) {
      const pattern = new RegExp(like ?? "");
      const found = [...document.querySelectorAll<HTMLElement>(selector)].filter(
        (el) =>
          el.getClientRects().length > 0 &&
          (like === undefined || pattern.test(el.getAttribute("aria-label") ?? words(el)) || pattern.test(words(el))),
      );

      if (found.length > 1) throw new Error(`${found.length} elements match ${selector} ${like ?? ""}`);
      return found[0] ?? null;
    },
  };

  const phone = window.__phone;

  addEventListener(
    "pointerdown",
    (e) => {
      phone.tap = {
        target: e.target as Element,
        engine: document.documentElement.dataset.engine,
        x: e.clientX,
        y: e.clientY,
      };
    },
    true,
  );

  for (const kind of ["resize", "scroll"])
    visualViewport!.addEventListener(kind, () => {
      phone.viewportAt = performance.now();
    });

  const note = (list: string[], selector: string) => {
    const el = document.querySelector(selector);
    const text = el ? words(el) : "";
    if (text && text !== list.at(-1)) list.push(text);
  };

  new MutationObserver(() => {
    note(phone.toasts, ".toast");
    note(phone.strips, ".phone-strip");
  }).observe(document, { subtree: true, childList: true, characterData: true });

  const answerAll = async () => {
    for (;;) {
      try {
        const { id, code } = await (await fetch("/__phone/next")).json();
        if (!id) continue;

        let answer: object;
        try {
          // biome-ignore lint/security/noGlobalEval: the code is check.ts's own, and the page is a local build's
          answer = { value: await globalThis.eval(code) };
        } catch (e) {
          answer = { error: String(e) };
        }

        await fetch("/__phone/answer", { method: "POST", body: JSON.stringify({ id, ...answer }) });
      } catch {
        // the server is gone, or the page is leaving
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
  };
  void answerAll();
}
