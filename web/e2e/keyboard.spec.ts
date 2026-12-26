// No browser here has a real on-screen keyboard. viewport.ts's attributes are set by script, or a stand-in
// visualViewport plays the keyboard; what Safari does is for the real iPhone (docs/phone-keyboard-experiment.md).
import type { Page } from "@playwright/test";

import { expect, test, twoFrames, unblocked } from "./fixtures.ts";
import { seedGraphs, showPhoneView } from "./seed.ts";

const PHONE = { width: 390, height: 844 };
const KBLOG_ID = "kblog";
async function open(page: Page, query = "") {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`?test=manual${query}`);
  await page.waitForFunction(() => "__dofile" in window);
}
const keyboard = (page: Page, height: number) =>
  page.evaluate((h) => {
    const root = document.documentElement;
    root.style.setProperty("--vv-height", `${h}px`);
    root.dataset.keyboard = "";
  }, height);
const rect = (page: Page, sel: string) =>
  page.evaluate((s) => {
    const b = document.querySelector(s)?.getBoundingClientRect();
    return b?.width ? { top: b.top, bottom: b.bottom, height: b.height } : null;
  }, sel);

test("the keyboard's layout: with the keyboard open, .app is the visible area from the top, the command line at its foot, the toast above it; no overlay without ?kblog", async ({
  page,
}) => {
  await open(page);
  await expect(page.locator(`#${KBLOG_ID}`)).toHaveCount(0);

  await showPhoneView(page, "log", { toast: "Saved analysis.do" });
  await keyboard(page, 400);
  await twoFrames(page);

  expect(await rect(page, ".app")).toEqual({ top: 0, bottom: 400, height: 400 });
  expect(await rect(page, ".views")).toBeNull();
  const cmdline = (await rect(page, ".cmdline"))!;
  expect(cmdline.bottom).toBeCloseTo(400, 0);
  const toast = (await rect(page, ".toast"))!;
  expect(toast.bottom).toBeLessThanOrEqual(cmdline.top);
  expect(toast.top).toBeGreaterThanOrEqual(0);

  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.removeProperty("--vv-height");
    delete root.dataset.keyboard;
  });

  await twoFrames(page);
  expect(await rect(page, ".app")).toEqual({ top: 0, bottom: PHONE.height, height: PHONE.height });
});

test("the keyboard's layout: the full-size graph view covers the visible area with the keyboard open", async ({
  page,
}) => {
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  await open(page);

  await seedGraphs(page, [{ n: 1, png: PNG, theme: "light", from: "run", runId: 1, command: "scatter y x", line: 1 }], {
    full: true,
  });

  await expect(page.getByRole("dialog", { name: "Full-size graph" })).toBeVisible();

  // the view takes the focus, and viewport.ts, which sees no keyboard, would clear the attributes set below
  await twoFrames(page);
  await keyboard(page, 400);
  await twoFrames(page);

  const viewer = (await rect(page, ".viewer"))!;
  expect(viewer.top).toBeLessThanOrEqual(0);
  expect(viewer.bottom).toBeGreaterThanOrEqual(400);
});

// preventScroll, so that iOS does not pan the page up to the field
test("a tap on the phone's command line focuses it without scrolling the page, the caret at the end", async ({
  page,
  hasTouch,
}) => {
  test.skip(!hasTouch, "taps need a touch profile");

  await open(page);

  await showPhoneView(page, "log", { engine: { s: "ready" } });
  const field = page.getByRole("textbox", { name: "Command" });

  await field.fill("display 1");
  await field.evaluate((el) => (el as HTMLInputElement).blur());
  await field.tap();

  await expect(field).toBeFocused();
  expect(await field.evaluate((el: HTMLInputElement) => [el.selectionStart, el.value.length])).toEqual([9, 9]);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("?kblog: the overlay lists the events, takes no taps, and is not there without the flag", async ({ page }) => {
  await open(page, "&kblog");
  const log = page.locator(`#${KBLOG_ID}`);

  await expect(log).toBeVisible();
  await expect(log).toContainText("start");

  const through = await page.evaluate((id) => {
    const box = document.getElementById(id)!.getBoundingClientRect();
    const under = document.elementFromPoint(box.left + box.width / 2, box.top + 5);
    return { pointer: getComputedStyle(document.getElementById(id)!).pointerEvents, under: under?.id ?? "" };
  }, KBLOG_ID);
  expect(through.pointer).toBe("none");
  expect(through.under).not.toBe(KBLOG_ID);

  await showPhoneView(page, "log");
  await page.getByRole("textbox", { name: "Command" }).focus();
  await expect(log).toContainText("focusin");
  expect(await page.evaluate(() => document.activeElement?.id)).not.toBe(KBLOG_ID);
});

const standInViewport = (page: Page) =>
  page.addInitScript((height) => {
    const vv = Object.assign(new EventTarget(), { height, width: 390, offsetTop: 0, offsetLeft: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
    (window as any).__vv = vv;
  }, PHONE.height);
const resizeViewport = (page: Page, height: number) =>
  page.evaluate((height) => {
    const vv = (window as any).__vv;
    vv.height = height;
    vv.dispatchEvent(new Event("resize"));
  }, height);

// An empty line is a case of its own: a DOM range has no box there.
for (const tap of ["a low line", "an empty line", "the last line"] as const)
  test(`the editor's caret on ${tap}, under the keyboard, is scrolled above it when the keyboard opens`, async ({
    page,
  }) => {
    await standInViewport(page);
    await open(page, "&sample");
    const content = page.locator(".cm-content");
    await expect(content).toContainText("summarize");

    if (tap === "a low line") await content.click({ position: { x: 40, y: 600 - (await content.boundingBox())!.y } });
    else {
      const lines = content.locator(".cm-line");
      const index = await lines.evaluateAll(
        (ls, empty) =>
          empty
            ? ls
                .map((l, i) => [l, i] as const)
                .filter(([l]) => !l.textContent && l.getBoundingClientRect().top > 420)
                .at(-1)![1]
            : ls.length - 1,
        tap === "an empty line",
      );
      await lines.nth(index).click();
    }

    await twoFrames(page);

    // The caret's own box is empty on an empty line, so this is its line's. Clear means 20 px above the keyboard (the
    // line is a few px taller than the caret, whose margin is 24), or the editor scrolled to its end.
    const caret = () =>
      page.evaluate(() => {
        const node = getSelection()!.focusNode!;
        const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement!;
        const bottom = el.closest(".cm-line")!.getBoundingClientRect().bottom;
        const scroller = document.querySelector(".cm-scroller")!;
        const atEnd = scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 1;
        return { bottom, shown: bottom <= 400 - 20 || (atEnd && bottom <= scroller.getBoundingClientRect().bottom) };
      });

    expect((await caret()).bottom).toBeGreaterThan(400);

    await resizeViewport(page, 400);
    expect(await page.evaluate(() => "keyboard" in document.documentElement.dataset)).toBe(true);
    await twoFrames(page); // CodeMirror scrolls in its next measure
    expect((await caret()).shown).toBe(true);
    expect((await caret()).bottom).toBeGreaterThan(300);
  });

test("a new file's name field and its reason line are inside the list's visible part when the keyboard opens", async ({
  page,
}) => {
  await standInViewport(page);
  await open(page);
  await unblocked(page);

  await page.evaluate(async () => {
    const { store } = window.__dofile;
    for (let i = 0; i < 40; i++)
      await store.write(`a${String(i).padStart(2, "0")}.do`, new TextEncoder().encode("1\n"));
  });

  await page.getByRole("tablist", { name: "Views" }).getByRole("tab", { name: "Files" }).click();
  await page.getByRole("button", { name: /^New file/ }).click();
  const field = page.getByRole("textbox", { name: /^New name for/ });
  await expect(field).toBeFocused();

  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("a00.do");
  await page.keyboard.press("Enter");
  await expect(page.locator(".rename-problem")).toBeVisible();

  await resizeViewport(page, 400);
  expect(await page.evaluate(() => "keyboard" in document.documentElement.dataset)).toBe(true);
  await twoFrames(page);

  const inside = (sel: string) =>
    page.evaluate((s) => {
      const b = document.querySelector(s)!.getBoundingClientRect();
      const body = document.querySelector(".files-body")!.getBoundingClientRect();
      return b.top >= body.top - 1 && b.bottom <= Math.min(body.bottom, 400) + 1;
    }, sel);

  expect(await inside(".rename-field")).toBe(true);
  expect(await inside(".rename-problem")).toBe(true);
});

// so that iOS does not pan the page by the keyboard's height
test("with the keyboard open a touchmove is cancelled unless a scroller under the finger can follow it, and not after it closes", async ({
  page,
}) => {
  await standInViewport(page);
  await open(page);

  await page.evaluate(() => {
    const box = document.createElement("div");
    box.id = "scroller";
    box.style.cssText = "position:fixed;top:60px;left:0;width:100px;height:50px;overflow-y:auto";
    box.innerHTML = '<div id="inner" style="height:500px"></div>';
    document.body.append(box);
  });

  // `dy`: px the finger moves up; `dx`: left
  const cancelled = (sel: string, dy: number, dx = 0) =>
    page.evaluate(
      ([s, d, h]) => {
        const target = document.querySelector(s as string)!;

        // a plain Event with a `touches` list: WebKit has no Touch constructor and Firefox no TouchEvent
        const fire = (type: string, y: number) => {
          const e = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperty(e, "touches", {
            value: [{ clientX: type === "touchstart" ? 50 : 50 - (h as number), clientY: y }],
          });
          target.dispatchEvent(e);
          return e.defaultPrevented;
        };

        fire("touchstart", 300);
        return fire("touchmove", 300 - (d as number));
      },
      [sel, dy, dx],
    );

  expect(await cancelled(".topbar", 40)).toBe(false);

  await resizeViewport(page, 400);
  expect(await page.evaluate(() => "keyboard" in document.documentElement.dataset)).toBe(true);
  expect(await cancelled(".topbar", 40)).toBe(true);
  expect(await cancelled("html", -40)).toBe(true);
  expect(await cancelled("#scroller", 40)).toBe(false);
  expect(await cancelled("#scroller", -40)).toBe(true);

  expect(await cancelled("#inner", 40)).toBe(false);
  expect(await cancelled("#inner", -40)).toBe(true);

  // a move too short to give an axis is judged on both
  expect(await cancelled("#scroller", 0)).toBe(false);
  expect(await cancelled("#scroller", 1, 2)).toBe(false);
  expect(await cancelled(".topbar", 0)).toBe(true);
  expect(await cancelled(".topbar", 1, 2)).toBe(true);

  // a drag of a selection's handle is the browser's; a caret alone is not a selection
  await page.evaluate(() => {
    const p = document.createElement("p");
    p.id = "para";
    p.innerHTML = '<span id="w1">some</span> text <span id="w2">words</span>';
    document.querySelector(".app")!.append(p);
    const [a, b] = [document.getElementById("w1")!.firstChild!, document.getElementById("w2")!.firstChild!];
    getSelection()!.setBaseAndExtent(a, 0, b, 5);
  });
  expect(await cancelled("#w1", 40)).toBe(false);
  for (const holder of ["#para", ".app", "body", "html"]) expect(await cancelled(holder, 40)).toBe(true);
  await page.evaluate(() => getSelection()!.collapseToStart());
  expect(await cancelled("#w1", 40)).toBe(true);
  await page.evaluate(() => document.getElementById("para")!.remove());

  // getSelection() does not show the selection in a text field
  await page.evaluate(() => {
    const input = Object.assign(document.createElement("input"), { id: "field", value: "display 1" });
    document.body.append(input);
    input.setSelectionRange(0, 3);
  });
  expect(await cancelled("#field", 40)).toBe(false);
  await page.evaluate(() => (document.getElementById("field") as HTMLInputElement).setSelectionRange(3, 3));
  expect(await cancelled("#field", 40)).toBe(true);

  await resizeViewport(page, PHONE.height);
  expect(await page.evaluate(() => "keyboard" in document.documentElement.dataset)).toBe(false);
  expect(await cancelled(".topbar", 40)).toBe(false);
});
