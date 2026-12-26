import type { BrowserContext, Page } from "@playwright/test";

import { LOCAL_SITE_URL } from "../scripts/urls.ts";
import {
  bannerOf,
  engineState,
  expect,
  isPhone,
  putFiles,
  ready,
  retryFirstGoto,
  SAMPLE,
  settle,
  startEngine,
  statusBar,
  storedText,
  test,
  toolbarOf,
  unblocked,
} from "./fixtures.ts";
import { activateTab, markDirty, showPhoneView } from "./seed.ts";

type StartFiles = {
  built: number;
  buildId: string;
  compressed: number;
  download: number;
  files: { path: string; size: number; compressed: number; download: boolean }[];
  snapshot: {
    snapshot: { name: string; raw: number; size: number };
    bundle: { name: string; raw: number; size: number };
    // the graphics part: in `download`, no start file
    graphics?: { name: string; raw: number; size: number };
  };
};
type Progress = { received: number; total: number };
declare global {
  interface Window {
    __persistCalls?: number;
  }
}

const paths = (page: Page) => page.evaluate(() => window.__dofile.state.files.value.map((f) => f.path).sort());

// their workers' requests too
function requests(context: BrowserContext) {
  const urls: string[] = [];
  context.on("request", (r) => urls.push(r.url()));
  return urls;
}
const elsewhere = (urls: string[], origin: string) =>
  urls.filter((u) => !u.startsWith(`${origin}/`) && !u.startsWith(`blob:${origin}/`) && !u.startsWith("data:"));
// its URL can carry a ?v=
const pathOf = (url: string) => new URL(url).pathname;

async function runSample(page: Page) {
  const r = await page.evaluate(async (code) => {
    const r = await window.__dofile.run(code);
    return r && { rc: r.rc, images: r.images.length, graphs: window.__dofile.state.graphs.value.length };
  }, SAMPLE);

  expect(r?.rc).toBe(0);
  expect(r?.images).toBe(1);
  expect(r?.graphs).toBeGreaterThan(0);
}

test.describe(() => {
  test.use({ persisted: false }); // this test checks the browser's own persist() and persisted()
  test("the default start asks nothing of another origin; persist() is asked once; the download size is in the page; the zip is made in the page", async ({
    page,
    context,
    request,
    baseURL,
  }) => {
    const urls = requests(context);
    page.on("pageerror", (e) => console.log(`page error: ${e.message}`));

    await page.addInitScript(() => {
      const storage = navigator.storage;
      const real = storage?.persist?.bind(storage);
      if (!real) return;

      window.__persistCalls = 0;
      storage.persist = () => {
        window.__persistCalls!++;
        return real();
      };
    });

    await page.goto("?test");

    const list: StartFiles = await (await request.get("start-files.json")).json();
    const prompt = page.getByRole("dialog", { name: "Download the engine?" });
    await expect(prompt).toBeVisible();
    const size = `${Math.round(list.download / 1e6)} MB`;
    await expect(prompt).toContainText(`about ${size}`);
    await prompt.getByRole("button", { name: `Download ${size}` }).click();
    await ready(page);
    await expect(prompt).toBeHidden();
    await expect(
      page.locator("[data-editor]"),
      "the dialog closed by itself and the focus went to the editor",
    ).toBeFocused();

    await runSample(page);

    expect(
      urls.some((u) => u.endsWith("/pyodide/pyodide.asm.wasm")),
      "the runtime came from the page's own origin",
    ).toBe(true);
    expect(elsewhere(urls, new URL(baseURL!).origin)).toEqual([]);
    expect(await page.evaluate(() => window.__dofile.engine.cached()), "the start files are all in the Cache now").toBe(
      true,
    );

    // null: the browser has no such API. Firefox asks the user and leaves persist() unanswered, but the page has the
    // state all the same.
    const kept = await page.evaluate(async () => ({
      answer: window.__dofile.persisted(),
      calls: window.__persistCalls ?? null,
      now: typeof navigator.storage?.persist === "function" ? await navigator.storage.persisted() : null,
    }));
    expect(kept.answer).toBe(kept.now);
    expect(kept.calls).toBe(kept.now === null ? null : 1);

    expect(list.download).toBeGreaterThan(30e6);

    expect(list.download - (list.snapshot.graphics?.size ?? 0)).toBeLessThan(list.compressed);
    expect(await page.evaluate(() => window.__dofile.engineBytes)).toBe(list.download);
    expect(await page.locator('meta[name="dofile-engine-bytes"]').getAttribute("content")).toBe(String(list.download));
    expect(list.buildId).toMatch(/^[0-9a-f]{64}$/);

    await page.evaluate(() => window.__dofile.store.write("notes.txt", new TextEncoder().encode("hello\n")));
    await expect.poll(() => paths(page)).toContain("notes.txt");
    const zip = await page.evaluate(async () => {
      const z = await window.__dofile.store.zip();
      return { name: z.name, type: z.type, size: z.size, head: [...new Uint8Array(await z.slice(0, 4).arrayBuffer())] };
    });

    expect(zip.name).toMatch(/^dofile-\d{4}-\d\d-\d\d\.zip$/);
    expect(zip.head).toEqual([0x50, 0x4b, 3, 4]);
    expect(zip.size).toBeGreaterThan(100);
  });
});

test("without ?test the page has no hook, no tab seeds and no data-engine, and never loads the test module", async ({
  page,
}) => {
  const scripts: Promise<string>[] = [];
  const loaded: string[] = [];
  page.on("response", (r) => {
    if (new URL(r.url()).pathname.endsWith(".js")) {
      loaded.push(new URL(r.url()).pathname);
      scripts.push(r.text().catch(() => ""));
    }
  });

  await page.goto("./");
  const prompt = page.getByRole("dialog", { name: "Download the engine?" });
  await prompt.getByRole("button", { name: /^Download/ }).click();

  await expect(prompt).toHaveCount(0, { timeout: 300_000 });
  if (!isPhone(page)) await expect(statusBar(page)).toContainText("Ready", { timeout: 300_000 });

  expect(await page.evaluate(() => typeof window.__dofile)).toBe("undefined");
  expect(await page.evaluate(() => "engine" in document.documentElement.dataset)).toBe(false);
  expect(loaded.length).toBeGreaterThan(0);
  expect(loaded.filter((p) => p.includes("test-hook"))).toEqual([]);
  for (const text of await Promise.all(scripts)) expect(text).not.toContain("__dofile");

  await page.goto("?test=manual");
  await expect.poll(() => page.evaluate(() => typeof window.__dofile)).toBe("object");
  expect(await page.evaluate(() => typeof window.__dofile.documents.showTabs)).toBe("function");
  expect(await engineState(page)).toBe("none");
  expect(loaded.filter((p) => p.includes("test-hook")).length).toBe(1);
});

test("download: the counts reach the total, abort keeps the finished files, and the start then uses the cached bytes, with no manifest.json", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const list: StartFiles = await (await request.get("start-files.json")).json();

  const at = (path: string) => new URL(path, baseURL).pathname;
  const wanted = list.files.filter((f) => f.download).map((f) => at(f.path));

  // the snapshot's five, the runtime's three, the brotli decoder
  expect(wanted.length).toBeGreaterThanOrEqual(8);
  expect(
    list.files.map((f) => f.path),
    "the snapshot's manifest is not a start file",
  ).not.toContain("snapshot/manifest.json");
  expect(list.snapshot.snapshot.name).toBe(
    list.files.find((f) => f.path.startsWith("snapshot/heap"))!.path.slice("snapshot/".length),
  );

  // nothing should ask for the manifest: the request would fail, and is looked for below
  await context.route("**/snapshot/manifest.json", (route) => route.abort());
  const urls = requests(context);
  page.on("pageerror", (e) => console.log(`page error: ${e.message}`));
  await page.goto("?test=manual");
  await unblocked(page);

  await page.evaluate(() =>
    window.__dofile.store.write("early.do", new TextEncoder().encode('display "EARLY " 6*7\n')),
  );
  await expect.poll(() => paths(page)).toContain("early.do");
  expect(await page.evaluate(() => window.__dofile.engine.worker)).toBeNull();
  expect(await engineState(page)).toBe("none");

  const first = await page.evaluate(async () => {
    const stop = new AbortController();
    const seen: number[] = [];

    try {
      await window.__dofile.engine.download({
        signal: stop.signal,
        onProgress: (p) => {
          seen.push(p.received);
          if (p.received > p.total / 3) stop.abort();
        },
      });
      return { error: "not aborted", seen };
    } catch (e) {
      const kept: string[] = [];
      for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) kept.push(r.url);
      return { error: (e as Error).name, seen, kept, worker: window.__dofile.engine.worker };
    }
  });

  expect(first.error).toBe("AbortError");
  expect(first.worker).toBeNull();
  const kept = first.kept!.map(pathOf);
  expect(kept.length).toBeLessThan(wanted.length);
  for (const path of kept) expect(wanted).toContain(path);
  const asked = urls.length;

  const second = await page.evaluate(async () => {
    const seen: Progress[] = [];
    const done = await window.__dofile.engine.download({ onProgress: (p) => seen.push(p) });
    return {
      done,
      first: seen[0],
      last: seen.at(-1)!,
      steps: seen.length,
      rising: seen.every((p, i) => i === 0 || p.received > seen[i - 1].received),
    };
  });

  // the total is what comes before the start: a lazy graphics part follows it
  const part = list.snapshot.graphics?.size ?? 0;
  expect(second.done).toEqual({
    cached: true,
    received: list.download - part,
    total: list.download - part,
    build: { built: list.built, files: list.snapshot },
  });
  expect(second.last).toEqual({ received: list.download - part, total: list.download - part });

  expect(second.first.received).toBe(0);
  expect(second.rising).toBe(true);
  expect(second.steps).toBeGreaterThan(3); // WebKit hands a local file over in a few big pieces
  const again = urls.slice(asked).map(pathOf);
  for (const path of kept) expect(again, `${path} was kept by the first try`).not.toContain(path);

  // the files are now unreachable, so a start that asked the network for one would fail
  await context.route(
    (url) => wanted.includes(url.pathname),
    (route) => route.abort(),
  );

  const before = urls.length;
  await page.evaluate(() => {
    window.__dofile.start();
  });
  await ready(page);

  expect(await page.evaluate(() => window.__dofile.engine.startup?.fetched)).toBe("read from cache");
  const during = urls.slice(before).map(pathOf);
  for (const path of wanted) expect(during, `${path} was fetched again by the start`).not.toContain(path);
  expect(urls.map(pathOf), "no request for the snapshot's manifest, at any point").not.toContain(
    at("snapshot/manifest.json"),
  );
  expect(
    during.filter((path) => path === at("start-files.json")),
    "the download fetches the build's list, fresh, and the start that follows reuses it: one fetch",
  ).toHaveLength(1);
  expect(await page.evaluate(() => window.__dofile.drops()), "no event was dropped on the way").toEqual([]);
  expect(elsewhere(urls, origin)).toEqual([]);

  await runSample(page);
  expect(await page.evaluate(async () => (await window.__dofile.run("do early.do"))?.log)).toContain("EARLY 42");
});

test("a damaged file in the cache fails the start once and is fetched again by the next one", async ({
  page,
  request,
}) => {
  const list: StartFiles = await (await request.get("start-files.json")).json();
  const heap = list.files.find((f) => f.path.startsWith("snapshot/heap"))!.path;
  page.on("pageerror", (e) => console.log(`page error: ${e.message}`));
  await page.goto("?test=manual");
  await unblocked(page);

  const cached = () =>
    page.evaluate(
      async ([path, built]) =>
        Boolean(
          await (await caches.open(`dofile-snapshot-${built}`)).match(new URL(path as string, location.href).href),
        ),
      [heap, list.built] as const,
    );

  await page.evaluate(
    async ([path, built]) => {
      await (await caches.open(`dofile-snapshot-${built}`)).put(
        new URL(path as string, location.href).href,
        new Response(new Uint8Array(10)),
      );
    },
    [heap, list.built] as const,
  );

  expect(await cached()).toBe(true);

  await page.evaluate(() => {
    window.__dofile.start();
  });

  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const s = window.__dofile.state.engine.value;
          return s.s === "failed" ? s.detail : s.s;
        }),
      { timeout: 120_000 },
    )
    .toMatch(/snapshot: a file is 10 bytes, the manifest says \d+/);

  expect(
    await page.evaluate(() => {
      const state = window.__dofile.state.engine.value;
      return "message" in state ? state.message : undefined;
    }),
  ).toBe("Something went wrong while starting the engine. Try again, or reload the page.");

  expect(await cached()).toBe(false);
  expect(
    await page.evaluate(() => window.__dofile.engine.worker),
    "the worker that could not start is ended",
  ).toBeNull();

  await page.evaluate(() => {
    window.__dofile.start();
  });
  await ready(page);

  expect(await cached()).toBe(true);
  await runSample(page);
});

// only a real worker shows whether the reason gets across: its script throws outside any op
test("a worker that crashes twice while it starts: out of memory is named and keeps the start files; another error drops them", async ({
  page,
}) => {
  const crashWith = (thrown: string) =>
    page.route("**/assets/worker-*.js", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: `${await response.text()}\nsetTimeout(() => { throw ${thrown}; });` });
    });

  const failedTwice = async () => {
    await startEngine(page);
    await expect.poll(() => engineState(page), { timeout: 120_000 }).toBe("failed-twice");
    return page.evaluate(() => {
      const st = window.__dofile.state.engine.value;
      return "reason" in st ? st.reason : undefined;
    });
  };

  const cached = () => page.evaluate(() => window.__dofile.engine.cached());

  await crashWith('new RangeError("Out of memory")');
  await page.goto("?test");
  expect(await failedTwice()).toBe("memory");
  await expect(bannerOf(page, "The engine stopped after failing twice (out of memory).")).toBeVisible();
  await settle(page);
  expect(await cached(), "the start files are not at fault").toBe(true);

  await page.unroute("**/assets/worker-*.js");
  await crashWith('new Error("broken")');
  await page.reload();
  expect(await failedTwice()).toBe("unknown");
  await expect.poll(cached, { message: "a reload downloads them fresh" }).toBe(false);
});

// The Cache is emptied after a first start, as a browser may evict it. The worker then fetches the files itself and
// keeps nothing: a host's error page sent with status 200 could otherwise stay in the Cache for good.
test("a restart whose files are no longer in the Cache works and writes nothing to it", async ({ page }) => {
  page.on("pageerror", (e) => console.log(`page error: ${e.message}`));
  await page.goto("?test=manual");
  await unblocked(page);

  await page.evaluate(() => {
    window.__dofile.start();
  });
  await ready(page);

  await page.evaluate(async () => {
    for (const name of await caches.keys()) await caches.delete(name);
    window.__dofile.reset();
  });

  expect(await engineState(page), "a reset goes to starting-list at once").toMatch(/^starting-(list|worker)$/);
  await ready(page);
  const kept = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) urls.push(r.url);
    return urls;
  });

  expect(kept).toEqual([]);
  expect(await page.evaluate(async () => (await window.__dofile.run('display "N=" 6*7'))?.log)).toContain("N=42");
  expect(await page.evaluate(() => window.__dofile.drops())).toEqual([]);
});

test("engine lock: a second tab gets no engine and writes nothing; taking over ends the first tab's engine", async ({
  page,
  context,
}) => {
  page.on("pageerror", (e) => console.log(`first tab error: ${e.message}`));
  await page.goto("?test");
  await startEngine(page);
  await ready(page);
  await page.evaluate(() => window.__dofile.store.write("first-tab.do", new TextEncoder().encode("display 1\n")));
  await expect.poll(() => paths(page)).toEqual(["first-tab.do"]);

  const second = await context.newPage();
  retryFirstGoto(second);
  second.on("pageerror", (e) => console.log(`second tab error: ${e.message}`));
  await second.goto("?test");
  const otherTabDialog = (p: Page) => p.getByRole("alertdialog", { name: "dofile is open in another tab" });
  await expect(otherTabDialog(second)).toBeVisible();
  expect(await engineState(second)).toBe("other-tab-idle");

  // "Close editor" has the first focus, so a stray Enter does not take over
  await expect(otherTabDialog(second).getByRole("button")).toHaveText(["Close editor", "Use dofile in this tab"]);
  await expect(otherTabDialog(second)).toContainText("The other tab keeps its data until you take over here.");
  await expect(otherTabDialog(second).getByRole("button", { name: "Close editor" })).toBeFocused();
  expect(await second.evaluate(() => window.__dofile.engine.worker)).toBeNull();
  await expect(toolbarOf(second).getByRole("button", { name: /^Run/ })).toHaveCount(0);

  const refused = await second.evaluate(() =>
    window.__dofile.store.write("second-tab.do", new Uint8Array([49])).then(
      () => "written",
      (e) => (e as Error).message,
    ),
  );
  expect(refused).toContain("open in another tab");

  await second.keyboard.press("Escape");
  await expect(otherTabDialog(second)).toBeVisible();

  await runSample(page);
  expect((await page.evaluate(() => window.__dofile.store.list())).map((f) => f.path).sort()).toEqual(["first-tab.do"]);

  await otherTabDialog(second).getByRole("button", { name: "Use dofile in this tab" }).click();
  await expect(otherTabDialog(page)).toBeVisible({ timeout: 30_000 });
  expect(await engineState(page)).toBe("other-tab-idle");
  expect(await page.evaluate(() => window.__dofile.engine.worker)).toBeNull();

  await expect.poll(() => engineState(second)).not.toMatch(/^(other-tab|checking)/);

  // a browser that kept nothing asks
  await startEngine(second);
  await ready(second);
  await expect(otherTabDialog(second)).toBeHidden();
  await expect.poll(() => paths(second)).toEqual(["first-tab.do"]);
  await runSample(second);

  const late = await page.evaluate(() =>
    window.__dofile.store.write("late.do", new Uint8Array([49])).then(
      () => "written",
      (e) => (e as Error).message,
    ),
  );
  expect(late).toContain("open in another tab");
  expect((await second.evaluate(() => window.__dofile.store.list())).map((f) => f.path).sort()).toEqual([
    "first-tab.do",
  ]);

  const leaving = page.waitForRequest((r) => r.isNavigationRequest() && r.url() === LOCAL_SITE_URL);
  await otherTabDialog(page).getByRole("button", { name: "Close editor" }).click();
  await leaving;
  await expect(page.getByRole("heading", { level: 2, name: "Browsers that work" })).toBeVisible();
});

test("engine lock: after a take-over an open tab shows what the other tab saved; one with unsaved edits keeps them, with a banner, and saves nothing by itself", async ({
  page,
  context,
}) => {
  await page.goto("?test=manual");
  await putFiles(page, { "clean.do": "display 1\n", "edited.do": "display 2\n" });
  for (const name of ["clean.do", "edited.do"]) {
    if (isPhone(page)) await showPhoneView(page, "files");
    await page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name }).click();
    await expect(page.locator(".cm-content")).toHaveAttribute("aria-label", `Editor: ${name}`);
  }
  await markDirty(page, "edited.do");

  const second = await context.newPage();
  retryFirstGoto(second);
  await second.goto("?test=manual");
  const takeOver = (p: Page) => p.getByRole("button", { name: "Use dofile in this tab" }).click();

  await takeOver(second);
  await putFiles(second, { "clean.do": "display 10\n", "edited.do": "display 20\n" });
  await takeOver(page);

  await expect(bannerOf(page, "Another tab changed edited.do.").filter({ visible: true })).toHaveCount(1);
  await expect
    .poll(() => page.evaluate(() => window.__dofile.state.tabs.value.map((t) => [t.path, t.dirty])))
    .toEqual([
      ["clean.do", false],
      ["edited.do", true],
    ]);

  await activateTab(page, "clean.do");
  await expect(page.locator(".cm-content")).toHaveText("display 10");
  await activateTab(page, "edited.do");
  await expect(page.locator(".cm-content")).toContainText("display 2 ");
  expect(await storedText(page, "edited.do")).toBe("display 20\n");

  await bannerOf(page).filter({ visible: true }).getByRole("button", { name: "Reload the saved file" }).click();
  await expect(page.locator(".cm-content")).toHaveText("display 20");
  await expect(bannerOf(page, "Another tab changed")).toHaveCount(0);
});
