// Playwright's `test`, with two changes to every page of the test's context: persisted() answers true, since a test
// browser's false would add the storage banner as soon as the files change, and a stalled first goto is retried.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { BrowserContext, BrowserType, Locator, Page, TestInfo } from "@playwright/test";
import { test as base, errors, expect } from "@playwright/test";

export { expect };

export async function startEngine(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const s = document.documentElement.dataset.engine;
          return Boolean(s) && !s!.startsWith("checking");
        }),
      { timeout: 30_000 },
    )
    .toBe(true);

  await page.evaluate(() => {
    if (document.documentElement.dataset.engine === "asking") window.__dofile.start();
  });
}

// none of the pages may be open yet
export const keepFiles = (context: BrowserContext) =>
  context.addInitScript(() => {
    const storage = navigator.storage;
    if (!storage) return;
    storage.persisted = async () => true;
    storage.persist = async () => true;
  });

// Runs `use` on a profile on disk. Playwright's own context keeps storage in memory, and WebKit drops the whole Cache
// API when such a page is reloaded.
export async function withProfile(
  type: BrowserType,
  testInfo: TestInfo,
  use: (context: BrowserContext) => Promise<void>,
) {
  const dir = mkdtempSync(join(tmpdir(), "dofile-e2e-"));
  const u = testInfo.project.use;
  const context = await type.launchPersistentContext(dir, {
    baseURL: u.baseURL,
    userAgent: u.userAgent,
    viewport: u.viewport,
    deviceScaleFactor: u.deviceScaleFactor,
    isMobile: u.isMobile,
    hasTouch: u.hasTouch,
  });

  try {
    await keepFiles(context);
    await use(context);
  } finally {
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

// On Linux, WebKit now and then cancels a fresh page's first navigation (WebKit bug 325840), and goto waits out its
// timeout at about:blank. A test's own timeout must leave room for that minute (navigationTimeout) and the retry.
export function retryFirstGoto(page: Page) {
  const goto = page.goto.bind(page);
  page.goto = async (url, options) => {
    try {
      return await goto(url, options);
    } catch (e) {
      if (!(e instanceof errors.TimeoutError) || page.url() !== "about:blank") throw e;
      console.log(`page.goto(${url}) timed out on a fresh page (still about:blank): retrying once`);
      return goto(url, options);
    }
  };
}

// Both shapes of a key that an input method takes: Safari sends the one that ends a composition after compositionend, so
// only its keyCode tells.
export const composingKey = (field: Locator, key: string) =>
  field.evaluate((el, key) => {
    for (const init of [{ isComposing: true }, { keyCode: 229 }])
      el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  }, key);

export const toastOf = (page: Page) => page.locator(".toast");
export const bannerOf = (scope: Page | Locator, hasText?: string | RegExp) =>
  scope.locator(".banner", hasText === undefined ? undefined : { hasText });
export const statusBar = (page: Page) => page.getByRole("contentinfo");

export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 700;

export const engineState = (page: Page) => page.evaluate(() => document.documentElement.dataset.engine ?? "");

// a start can take minutes without a snapshot in the Cache
export const ready = (page: Page) => expect.poll(() => engineState(page), { timeout: 300_000 }).toBe("ready");

export async function run(page: Page, code: string, rc = 0) {
  const r = await page.evaluate((code) => window.__dofile.run(code), code);
  expect(r, "the engine was ready").not.toBeNull();
  expect(r!.rc, r!.log.slice(-2000)).toBe(rc);
  return r!;
}

export const twoFrames = (page: Page) =>
  page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

// For a test that measures boxes. document.fonts.ready is not enough: it resolves while a face that nothing on screen
// uses yet is still unloaded, and what is measured then is in a fallback font.
// Call it right after opening the page: WebKit on Linux now and then rejects a face whose request was answered 200, and
// a reload, which has the files cached, is the only way to load it again.
export const loadFonts = async (page: Page) => {
  const load = () =>
    page.evaluate(async () => {
      const loads = await Promise.allSettled([...document.fonts].map((f) => f.load()));
      return loads.map((l) => l.status);
    });

  let loads = await load();
  if (loads.includes("rejected")) {
    console.log("a font did not load: reloading the page once");
    await page.reload();
    await page.waitForFunction(() => "__dofile" in window);
    loads = await load();
  }
  expect(loads, "four Latin subsets, four complete files").toEqual(Array(8).fill("fulfilled"));
};

// The end of the time in which something late (a focus, a write) could still happen. Call it after the event the late
// thing would follow. It misses timers over about 50 ms, which a Biome rule forbids for focus moves and store writes.
export const settle = (page: Page, { store = false }: { store?: boolean } = {}) =>
  page.evaluate(async (store) => {
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    for (let i = 0; i < 3; i++) await frame();
    if (store) {
      await window.__dofile.store.list();
      await frame();
      await frame();
    }
  }, store);

export const toolbarOf = (page: Page) => page.getByRole("banner");

export const unblocked = (page: Page) => page.waitForFunction(() => window.__dofile?.store.blocked === false);

export async function putFiles(page: Page, files: Record<string, string | number[]>) {
  await unblocked(page);
  await page.evaluate(async (files) => {
    for (const [path, data] of Object.entries(files))
      await window.__dofile.store.write(
        path,
        typeof data === "string" ? new TextEncoder().encode(data) : Uint8Array.from(data),
      );
  }, files);
}

export const storedText = (page: Page, path: string) =>
  page.evaluate(async (p) => new TextDecoder().decode(await window.__dofile.store.read(p)), path);

export const SAMPLE =
  "clear\nset obs 200\nset seed 1\ngenerate x = rnormal()\ngenerate y = 1 + 2*x + rnormal()\nregress y x, robust\nscatter y x\n";

export const test = base.extend<{ persisted: boolean }>({
  persisted: [true, { option: true }],
  page: async ({ page }, use) => {
    retryFirstGoto(page);
    await use(page);
  },
  context: async ({ context, persisted }, use) => {
    if (persisted) await keepFiles(context);
    await use(context);
  },
});
