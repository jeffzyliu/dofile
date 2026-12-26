import {
  engineState,
  expect,
  loadFonts,
  putFiles,
  SAMPLE,
  settle,
  startEngine,
  statusBar,
  test,
  toolbarOf,
  twoFrames,
} from "./fixtures.ts";
import type { EngineSeed, Selection } from "./seed.ts";
import { seedEditorBox, seedLog, seedStatusBar, showEngine, showPhoneView } from "./seed.ts";

test("first visit: Esc does not dismiss the prompt; Not now leaves the page usable with no engine; Run is Start engine, which brings the prompt back; a run does nothing and opens no prompt", async ({
  page,
}) => {
  await page.goto("?test");
  const prompt = page.getByRole("dialog", { name: "Download the engine?" });
  await expect(prompt).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(prompt).toBeVisible();

  await expect(prompt.getByRole("button", { name: /^Download/ })).toBeFocused();

  await prompt.getByRole("button", { name: "Not now" }).click();
  await expect(prompt).toBeHidden();
  expect(await engineState(page)).toBe("declined");

  if ((page.viewportSize()?.width ?? 0) >= 700) {
    await expect(statusBar(page)).toContainText("No engine · Start engine downloads it");
  }

  const bar = toolbarOf(page);
  await expect(bar.getByRole("button", { name: /^Run$/ })).toHaveCount(0);
  const start = bar.getByRole("button", { name: "Start engine" });
  await expect(start).toBeEnabled();

  expect(await page.evaluate(() => caches.keys())).toEqual([]);

  const refused = await page.evaluate(() => window.__dofile.run('display "RAN"'));
  expect(refused).toBeNull();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await engineState(page)).toBe("declined");

  await start.click();
  await expect(prompt).toBeVisible();
  expect(await engineState(page)).toBe("asking");
  await prompt.getByRole("button", { name: "Not now" }).click();
  await expect(prompt).toBeHidden();
  expect(await engineState(page)).toBe("declined");
});

test("the layout: desktop panes or the phone's views; the theme button cycles and is kept; the ⋯ menu works by keyboard", async ({
  page,
}) => {
  await page.goto("?test=manual");
  const phone = (page.viewportSize()?.width ?? 0) < 700;

  if (phone) {
    const views = page.getByRole("tablist", { name: "Views" });
    await expect(views.getByRole("tab")).toHaveText(["Files", "Editor", "Log", "Data", "Results"]);
    await expect(views.getByRole("tab", { name: "Editor" })).toHaveAttribute("aria-selected", "true");

    await views.getByRole("tab", { name: "Log" }).click();
    await expect(page.getByRole("heading", { name: "Log" })).toBeVisible();
    await expect(page.getByRole("log")).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(views.getByRole("tab", { name: "Data" })).toBeFocused();
    await expect(page.getByRole("tabpanel", { name: "Data" })).toBeVisible();

    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Download all (.zip)" })).toHaveCount(0);

    const themeItem = page.getByRole("menuitem", { name: /^Theme:/ });
    await expect(themeItem).toHaveAccessibleName("Theme: System");
    await themeItem.click();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("light");
    await expect(page.getByRole("menu", { name: "More actions" })).toBeVisible();
    await expect(themeItem).toHaveAccessibleName("Theme: Light");
    await expect(themeItem).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(themeItem).toHaveAccessibleName("Theme: Dark");
    await expect(themeItem).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
    return;
  }

  await expect(page.getByRole("region", { name: "Files" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Editor" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Log" })).toBeVisible();
  const output = page.getByRole("tablist", { name: "Output" });
  await expect(output.getByRole("tab")).toHaveText(["Graph", "Data", "Results"]);

  await page.getByRole("button", { name: "Unsplit" }).click();
  await expect(output.getByRole("tab")).toHaveText(["Log", "Graph", "Data", "Results"]);
  await expect(output.getByRole("tab", { name: "Log" })).toHaveAttribute("aria-selected", "true");
  await output.getByRole("tab", { name: "Data" }).click();

  await page.getByRole("button", { name: "Split" }).click();
  await page.getByRole("button", { name: "Unsplit" }).click();
  await expect(output.getByRole("tab", { name: "Log" })).toHaveAttribute("aria-selected", "true");
  await output.getByRole("tab", { name: "Data" }).click();
  await expect(page.getByRole("tabpanel", { name: "Data" })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("button", { name: "Split" })).toBeVisible();
  await page.getByRole("button", { name: "Split" }).click();

  const theme = page.getByRole("button", { name: /^Theme:/ });
  await expect(theme).toHaveAccessibleName("Theme: follows the system. Press for light, then dark.");
  await theme.click();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("light");
  await theme.click();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
  await page.getByRole("button", { name: /^Theme:/ }).click();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBeUndefined();

  const more = page.getByRole("button", { name: "More actions" });
  const menu = page.getByRole("menu", { name: "More actions" });

  await more.focus();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Download all (.zip)" })).toHaveAttribute("aria-disabled", "true");
  await expect(menu.getByRole("menuitemcheckbox", { name: "Wrap lines" })).toBeFocused();
  await page.keyboard.press("Escape");

  await putFiles(page, { "a.do": "display 1\n" });
  await page.waitForFunction(() => window.__dofile.state.hasFiles.value === true);

  await page.keyboard.press("ArrowDown");
  await expect(menu).toBeVisible();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(menu.getByRole("menuitem", { name: "Download all (.zip)" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitemcheckbox", { name: "Wrap lines" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute("aria-expanded", "false");

  await page.keyboard.press("ArrowDown");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(menu).toBeHidden();

  const after = await page.evaluate(() => {
    const a = document.activeElement;
    return {
      body: a === document.body,
      trigger: a?.getAttribute("aria-label") === "More actions",
      inPage: Boolean(a?.closest(".app")),
    };
  });

  expect(after).toEqual({ body: false, trigger: false, inPage: true });
});

test('a snapshot from a different build of the wheel is refused with reason "updated"; the message says reload in plain words, and the detail gives the cause', async ({
  page,
  request,
}) => {
  const res = await request.get("start-files.json");
  expect(res.ok(), "no build: run npm run snapshot, then npm run build:local").toBe(true);
  const list = await res.json();
  expect(list.built, "no snapshot: run npm run snapshot, then npm run build:local").toBeTruthy();

  await page.route("**/start-files.json", (route) => route.fulfill({ json: { ...list, buildId: "0".repeat(64) } }));

  await page.goto("?test");
  await startEngine(page);

  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const s = window.__dofile.state.engine.value;
          return s.s === "failed" ? s.detail : s.s;
        }),
      { timeout: 120_000 },
    )
    .toMatch(
      /^dofile was updated: reload the page \(the site's start files are of the build 000000000000.*npm run snapshot/,
    );
  expect(await page.evaluate(() => window.__dofile.engine.worker), "no worker").toBeNull();

  const st = await page.evaluate(() => {
    const state = window.__dofile.state.engine.value;
    return "reason" in state ? state : null;
  });
  expect(st?.reason).toBe("updated");
  expect(st?.message).toBe("dofile has a newer version on this site. Reload the page to use it.");
});

test("a file store of a newer version (another page upgraded it): the start fails with reason updated, and the banner offers a reload", async ({
  page,
}) => {
  await page.goto("?test");

  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const r = indexedDB.open("dofile", 2);
        r.onsuccess = () => {
          r.result.close();
          resolve(null);
        };
        r.onerror = () => reject(r.error);
        r.onblocked = () => reject(new Error("blocked"));
      }),
  );

  await startEngine(page);
  await expect.poll(() => engineState(page), { timeout: 120_000 }).toBe("failed");

  const st = await page.evaluate(() => {
    const state = window.__dofile.state.engine.value;
    return "reason" in state ? state : null;
  });
  expect(st?.reason).toBe("updated");
  expect(st?.detail).toMatch(/version/i);

  const banner = page.locator(".banner", { hasText: "The engine didn't start." });
  await expect(banner).toContainText("newer version");
  await expect(banner.getByRole("button", { name: "Reload the page" })).toBeVisible();
});

test("?snapshot=0: the normal boot still starts and runs the sample", async ({ page, browserName }) => {
  // On Linux, WebKit now and then never finishes loading the packages of the normal boot (2 of about 49 CI runs): every
  // download had arrived, and Pyodide never printed "Loaded". A longer wait does not help. The page's default, the
  // snapshot start, has not shown it.
  test.skip(browserName === "webkit", "WebKit on Linux: the normal boot's package load stalls now and then");

  // This test has failed now and then in Firefox, cause unknown, so a failed start must say why.
  const logged: string[] = [];
  page.on("console", (m) => logged.push(`${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => {
    logged.push(`page error: ${e.message}`);
    console.log(`page error: ${e.message}`);
  });

  const engineNow = () =>
    page.evaluate(() => {
      const state = window.__dofile.state.engine.value;
      const failed = "reason" in state ? state : undefined;
      return { s: state.s, reason: failed?.reason, detail: failed?.detail, message: failed?.message };
    });
  const output = () => `the page's console (${logged.length} messages):\n${logged.join("\n")}`;

  await page.goto("?snapshot=0&test");
  await startEngine(page);

  const starting = /^(checking-|asking|downloading|starting-)/;
  try {
    await expect.poll(async () => starting.test((await engineNow()).s), { timeout: 300_000 }).toBe(false);
  } catch (e) {
    throw new Error(`the engine never left a starting state: ${JSON.stringify(await engineNow())}\n${output()}`, {
      cause: e,
    });
  }

  const now = await engineNow();
  expect(
    now.s,
    `the engine is ${now.s}, reason ${now.reason}, detail ${now.detail}, message ${now.message}\n${output()}`,
  ).toBe("ready");

  const r = await page.evaluate(async (code) => {
    const d = window.__dofile;
    const r = await d.run(code);
    return { mode: d.engine.startup?.mode, rc: r?.rc, images: r?.images.length };
  }, SAMPLE);
  expect(r).toEqual({ mode: "normal", rc: 0, images: 1 });
});

test("the toolbar does not move: its box and every button's box are the same in every engine state, with or without a selection or unsaved edits; Run is Start engine with no engine", async ({
  page,
}) => {
  await page.goto("?test=manual");
  await page.waitForFunction(() => "__dofile" in window);
  await loadFonts(page); // measured in the page's fonts, not in a fallback
  const head = { kind: "file", fresh_locals: true };

  const states: EngineSeed[] = [
    { s: "checking-lock" },
    { s: "checking-cache" },
    { s: "none" },
    { s: "asking" },
    { s: "declined" },
    { s: "downloading", received: 1, total: 2, t0: 0 },
    { s: "starting-list", stage: "download", t0: 0, done: {} },
    { s: "starting-worker", stage: "python", t0: 0, done: {} },
    { s: "ready" },
    { s: "running", run: head, t0: 0 },
    { s: "breaking", run: head, t0: 0, resetAt: 0 },
    { s: "waiting", run: head, t0: 0 },
    { s: "failed", reason: "download", message: "x", detail: "x" },
    { s: "failed-twice", reason: "memory", message: "x", detail: "x" },
    { s: "other-tab-idle" },
    { s: "other-tab-taking" },
  ];
  expect(states).toHaveLength(16);

  // at 700 to 900 px the widest toolbar only just fits
  for (const width of [1440, 1024, 900, 800, 700, 390]) {
    await page.setViewportSize({ width, height: 800 });

    const seen = new Map<string, string>();

    const cut: string[] = [];

    const labels: Record<string, string> = {};

    for (const st of states) {
      for (const [tab, dirty, sel] of [
        [null, false, null],
        ["a.do", false, null],
        ["a.do", true, [6, 7]],
        ["a.do", true, [1234, 1240]],
      ] as const) {
        await seedEditorBox(page, {
          engine: st,
          tabs: tab ? [{ path: tab, kind: "text", dirty }] : [],
          active: tab,
          selection: sel as Selection,
        });
        await twoFrames(page);

        const boxes = await page.evaluate(() => {
          const box = (e: Element) => {
            const r = e.getBoundingClientRect();
            return [r.x, r.y, r.width, r.height].map((v) => v.toFixed(1)).join(",");
          };
          const bar = document.querySelector("header.toolbar")!;
          const doc = document.scrollingElement!;
          return [
            `bar ${box(bar)}`,
            `page ${doc.scrollWidth}x${doc.scrollHeight}`,
            ...[...bar.querySelectorAll("a, button")].map(box),
          ].join(" | ");
        });
        seen.set(boxes, `${st.s}${tab ? " tab" : ""}${dirty ? " unsaved" : ""}${sel ? ` lines ${sel.join("-")}` : ""}`);

        const over = await page.evaluate(() => {
          const bar = document.querySelector("header.toolbar")!;
          return bar.scrollWidth - bar.clientWidth;
        });
        if (over > 0) cut.push(`${st.s}${sel ? " with a selection" : ""}: ${over} px`);

        if (tab && !sel) {
          // the desktop toolbar, or the phone's top bar
          const seen = await page.evaluate(() =>
            [...document.querySelectorAll("header.toolbar .run-ctl")].map((e) => getComputedStyle(e).visibility),
          );
          if (width === 390)
            expect(
              await page.locator("header.toolbar.topbar .run-ctl").count(),
              "the phone's top bar holds PhoneRun's button",
            ).toBeGreaterThan(0);
          const want = st.s.startsWith("other-tab") ? "hidden" : "visible";
          expect(seen.length, "the toolbar's run controls").toBeGreaterThan(0);
          expect(seen, `the toolbar's run controls in ${st.s} at ${width} px`).toEqual(seen.map(() => want));
        }

        if (tab && !sel)
          labels[st.s] = await page.evaluate(
            () =>
              document.querySelector("header.toolbar .run-ctl .label:not([aria-hidden])")?.textContent?.trim() ?? "",
          );
      }
    }

    expect(cut, `at ${width} px the toolbar does not fit, "Start engine" among its labels`).toEqual([]);

    for (const s of ["none", "asking", "declined", "failed", "other-tab-idle", "other-tab-taking"])
      expect(labels[s], `${s} at ${width} px`).toBe("Start engine");
    expect(labels.ready, `ready at ${width} px`).toMatch(/^Run/);
    expect(labels.ready).not.toContain("Start engine");

    expect(labels["failed-twice"]).toBe("Not started");
    for (const s of ["downloading", "starting-list", "starting-worker"]) expect(labels[s]).toBe("Starting…");

    for (const s of ["checking-lock", "checking-cache"]) expect(labels[s]).toBe("Run");

    expect(
      [...seen.entries()].map(([b, who]) => `${b} (${who})`),
      `at ${width} px the toolbar moved`,
    ).toHaveLength(1);

    expect([...seen.keys()][0]).toContain(`page ${width}x800`);
  }
});

test("the desktop toolbar's buttons are all one height, and so are the pane heads' controls", async ({ page }) => {
  await page.goto("?test=manual");
  await page.waitForFunction(() => "__dofile" in window);
  await loadFonts(page);

  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    for (const sel of [null, [6, 7]] as Selection[]) {
      await seedEditorBox(page, {
        engine: { s: "ready" },
        tabs: [{ path: "a.do", kind: "text", dirty: true }],
        active: "a.do",
        selection: sel,
      });
      await twoFrames(page);

      const heights = (selector: string) =>
        page.evaluate(
          (s) =>
            [...document.querySelectorAll(s)]
              .filter((e) => e.getClientRects().length)
              .map((e) => e.getBoundingClientRect().height.toFixed(1)),
          selector,
        );

      const bar = await heights("header.toolbar button");
      expect(bar.length, `at ${width} px`).toBe(6);
      expect(new Set(bar).size, `at ${width} px: ${bar.join(", ")}`).toBe(1);

      const head = await heights(".pane-head :is(.head-link, .fold-toggle)");
      expect(new Set(head).size, `at ${width} px: ${head.join(", ")}`).toBe(1);
    }
  }
});

test("the editor and the log are never mounted again when the layout changes", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("?test=manual");
  const panes = page.locator(".editor-slot, .log-body");

  // the page renders after goto: main.tsx imports the test hook first
  await expect(panes).toHaveCount(2);

  await panes.evaluateAll((els) => {
    for (const el of els) (el as HTMLElement & { tagged?: boolean }).tagged = true;
  });

  for (const width of [1024, 390, 699, 700, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await twoFrames(page);

    expect(
      await page.evaluate(() =>
        [...document.querySelectorAll(".editor-slot, .log-body")].map(
          (el) => (el as HTMLElement & { tagged?: boolean }).tagged === true,
        ),
      ),
      `at ${width} px`,
    ).toEqual([true, true]);
  }
});

test("the folded file list: the Files button says what it does and how many files; it opens by keyboard, focus goes in, Esc folds it and gives the focus back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto("?test=manual");
  const button = page.getByRole("button", { name: "Files", exact: true });
  const pane = page.getByRole("region", { name: "Files" });

  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(button).toHaveAttribute("aria-controls", "files-pane");
  await expect(pane).toBeHidden();

  await putFiles(page, { "a.do": "display 1\n" });
  await putFiles(page, { "data/b.do": "display 1\n" });
  await expect(page.getByRole("button", { name: "Files 2" })).toBeVisible();

  const files = page.getByRole("button", { name: "Files 2" });
  await files.focus();
  await page.keyboard.press("Enter");

  await expect(files).toHaveAttribute("aria-expanded", "true");
  await expect(pane).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest("#files-pane")))).toBe(true);

  await expect(pane.getByRole("tree").locator('[tabindex="0"]')).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(pane).toBeHidden();
  await expect(files).toHaveAttribute("aria-expanded", "false");
  await expect(files).toBeFocused();

  await page.setViewportSize({ width: 1440, height: 800 });
  await expect(files).toBeHidden();
  await expect(pane).toBeVisible();
});

test("the folded file list with no files: opened by keyboard, the focus goes to the head's File actions, once", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto("?test=manual");
  const button = page.getByRole("button", { name: "Files", exact: true });
  const pane = page.getByRole("region", { name: "Files" });

  await button.focus();
  await page.keyboard.press("Enter");

  await expect(pane).toBeVisible();
  await expect(pane.getByRole("button", { name: "File actions" })).toBeFocused();

  await page.evaluate(() => window.__dofile.store.write("a.do", new TextEncoder().encode("1\n")));
  await expect(pane.getByRole("treeitem", { name: /^a\.do/ })).toBeVisible();
  await settle(page);
  await expect(pane.getByRole("button", { name: "File actions" })).toBeFocused();
});

// An iPhone scrolled the page by a few px. No real keyboard or touch scroll here, so this guards the layout: the
// document is no larger than the window, and a scroll by script or wheel leaves it at the top.
test("phone: the page cannot scroll; only panes do", async ({ page, isMobile }) => {
  test.skip(!isMobile, "the iPhone profile");
  await page.goto("?test=manual");
  await page.waitForFunction(() => "__dofile" in window);
  await twoFrames(page);

  for (const view of ["files", "editor", "log", "data", "results"] as const) {
    await showPhoneView(page, view);
    await twoFrames(page);

    const sizes = await page.evaluate(() => {
      const d = document.scrollingElement!;
      return { h: d.scrollHeight - d.clientHeight, w: d.scrollWidth - d.clientWidth };
    });
    expect(sizes, `${view} view`).toEqual({ h: 0, w: 0 });

    const box = (await page.getByRole("main").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const wheel = await page.mouse.wheel(0, 400).then(
      () => "ran",
      (e: Error) => `not supported: ${e.message.split("\n")[0]}`,
    );
    test.info().annotations.push({ type: "wheel", description: `${view}: ${wheel}` });
    await page.evaluate(() => {
      window.scrollBy(0, 400);
      document.scrollingElement!.scrollTop = 400;
    });
    expect(await page.evaluate(() => [window.scrollY, window.scrollX]), `${view} view`).toEqual([0, 0]);
  }

  // an input stands in for the command line: under 16 px iOS zooms in on focus
  const size = await page.evaluate(() => {
    const input = Object.assign(document.createElement("input"), { className: "field" });
    document.querySelector(".cmdline")!.append(input);
    const px = parseFloat(getComputedStyle(input).fontSize);
    input.remove();
    return px;
  });
  expect(size).toBeGreaterThanOrEqual(16);
});

test("a failed Download all shows one banner with Try again, on every phone view; a download that works removes it", async ({
  page,
}) => {
  await page.goto("?test=manual");
  await putFiles(page, { "a.do": "display 1\n" });
  await page.waitForFunction(() => window.__dofile.state.hasFiles.value === true);

  type Failing = { __dofile: { store: { zip?(): Promise<File> } }; zipFailed: number };
  await page.evaluate(() => {
    const w = window as unknown as Failing;
    w.zipFailed = 0;
    w.__dofile.store.zip = () => {
      w.zipFailed++;
      return Promise.reject(new Error("the database would not open"));
    };
  });

  const failed = () => page.evaluate(() => (window as unknown as Failing).zipFailed);

  if ((page.viewportSize()?.width ?? 0) < 700) {
    await page.getByRole("tablist", { name: "Views" }).getByRole("tab", { name: "Files" }).click();
    await page.getByRole("button", { name: "File actions" }).click();
  } else await page.getByRole("button", { name: "More actions" }).click();

  await page.getByRole("menuitem", { name: "Download all (.zip)" }).click();

  // on a phone every view has a copy
  const banner = page.locator(".pane:not([hidden]) .banner", { hasText: "Your files couldn't be downloaded" });
  await expect(banner).toBeVisible();

  await expect(page.getByRole("status")).toHaveText("Your files couldn't be downloaded");
  expect(await failed()).toBe(1);

  await page.setViewportSize({ width: 390, height: 800 });
  for (const view of ["Files", "Editor", "Log", "Data", "Results"]) {
    await page.getByRole("tablist", { name: "Views" }).getByRole("tab", { name: view }).click();
    await expect(banner, `${view} view`).toBeVisible();
    await expect(banner, `${view} view`).toHaveCount(1);

    await expect(page.getByRole("button", { name: "Try again" }), `${view} view`).toHaveCount(1);
  }

  await banner.getByRole("button", { name: "Try again" }).click();
  await expect.poll(failed).toBe(2);
  await expect(page.getByRole("status")).toHaveText("Your files couldn't be downloaded");
  await expect(banner).toHaveCount(1);

  await page.evaluate(() => {
    delete (window as unknown as Failing).__dofile.store.zip;
  });

  const download = page.waitForEvent("download");
  await banner.getByRole("button", { name: "Try again" }).click();

  expect((await download).suggestedFilename()).toMatch(/\.zip$/);
  await expect(banner).toHaveCount(0);
});

// 8 px (--s2) above whatever is lowest on the view: the command line, the tab bar, or the keyboard
for (const [view, keyboard] of [
  ["log", false],
  ["log", true],
  ["editor", false],
  ["editor", true],
] as const) {
  test(`phone: the toast on the ${view} view with the keyboard ${keyboard ? "open" : "closed"} is 8 px above ${
    view === "log" ? "the command line" : keyboard ? "the keyboard" : "the tab bar"
  }`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "the iPhone profile");

    await page.emulateMedia({ reducedMotion: "reduce" }); // the toast's place, not its way in
    await page.goto("?test=manual");
    await page.waitForFunction(() => "__dofile" in window);
    await showPhoneView(page, view, { toast: "Saved analysis.do" });
    await twoFrames(page);

    const VISIBLE = 400;
    if (keyboard) {
      await page.evaluate((h) => {
        const root = document.documentElement;
        root.style.setProperty("--vv-height", `${h}px`);
        root.dataset.keyboard = "";
      }, VISIBLE);
      await twoFrames(page);
    }

    const rects = await page.evaluate(() => {
      const r = (sel: string) => {
        const b = document.querySelector(sel)?.getBoundingClientRect();
        return b?.width ? { top: b.top, bottom: b.bottom } : null;
      };
      return { toast: r(".toast"), cmdline: r(".cmdline"), views: r(".views") };
    });

    expect(rects.views === null).toBe(keyboard);

    // --tabbar-h with no safe area
    if (rects.views) expect(rects.views.bottom - rects.views.top).toBeCloseTo(61, 0);
    const lowest = view === "log" ? rects.cmdline!.top : keyboard ? VISIBLE : rects.views!.top;

    if (view === "log" && keyboard) expect(rects.cmdline!.bottom).toBeCloseTo(VISIBLE, 0);
    expect(rects.toast!.bottom).toBeCloseTo(lowest - 8, 0);
    expect(rects.toast!.top).toBeGreaterThanOrEqual(0);
  });
}

test("key hints: none in sight on a phone (the top bar, a file's menu, the ⋯ menus, the Editor and Log views with a nested do's note), the shortcuts still stated; shown on the desktop", async ({
  page,
  isMobile,
}) => {
  await page.goto("?test=manual");
  await putFiles(page, { "a.do": "display 1\n" });

  await seedLog(page, [
    { t: "text", runId: 1, text: ". do a.do\n\n. display 1\n1\n\nend of do-file\n", unsaved: ["a.do"] },
  ]);

  // Every text in sight that names a key. In sight: no ancestor up to .app is visually hidden (a box of 1 px) or
  // visibility: hidden.
  const keysInSight = () =>
    page.evaluate(() => {
      const KEY = /⌘|\bCtrl\b|\bEsc\b|\bF\d{1,2}\b|↵|↩/;
      const app = document.querySelector(".app")!;

      const seen = (el: Element | null) => {
        if (!el || getComputedStyle(el).visibility === "hidden") return false;
        for (let e: Element | null = el; e && e !== app.parentElement; e = e.parentElement) {
          // no box of its own (the phone's .out)
          if (getComputedStyle(e).display === "contents") continue;
          const r = e.getBoundingClientRect();
          if (r.width <= 1 || r.height <= 1) return false;
        }
        return true;
      };

      const out: string[] = [];
      const walk = document.createTreeWalker(app, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode())
        if (KEY.test(n.textContent ?? "") && seen(n.parentElement)) out.push((n.textContent ?? "").trim());
      return out;
    });

  const note = /Save it \((⌘|Ctrl) S\) to run your edits\.$/;
  const tree = page.getByRole("tree", { name: "Files" });

  if (isMobile) {
    const views = page.getByRole("tablist", { name: "Views" });
    await views.getByRole("tab", { name: "Files" }).click();
    await tree.getByRole("treeitem", { name: /^a\.do/ }).click();
    await expect(page.locator(".cm-content")).toHaveAttribute("aria-label", "Editor: a.do");
    expect(await keysInSight()).toEqual([]);

    await views.getByRole("tab", { name: "Files" }).click();
    await page.locator(".row-more").first().click();
    const rename = page.getByRole("menuitem", { name: "Rename F2" });
    await expect(rename).toBeVisible();
    const f2 = await rename.locator("span", { hasText: /^F2$/ }).boundingBox();
    expect(f2!.width).toBeLessThanOrEqual(1);
    expect(await keysInSight()).toEqual([]);
    await page.keyboard.press("Escape");

    for (const view of ["Editor", "Log"]) {
      await views.getByRole("tab", { name: view }).click();
      expect(await keysInSight()).toEqual([]);
      await page.getByRole("button", { name: "More actions" }).click();
      await expect(page.getByRole("menu")).toBeVisible();
      expect(await keysInSight()).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
    }

    await expect(page.getByRole("log", { name: "Log" })).toContainText(
      "Note: a.do has unsaved edits in the editor; do runs the saved file. Save it (the file name's menu › Save) to run your edits.",
    );
  } else {
    await tree.getByRole("treeitem", { name: /^a\.do/ }).click();
    await expect(page.locator(".cm-content")).toHaveAttribute("aria-label", "Editor: a.do");

    const save = toolbarOf(page).getByRole("button", { name: "Save" });
    await expect(save).toHaveAttribute("aria-keyshortcuts", /^(Meta|Control)\+S$/);
    expect((await keysInSight()).some((t) => /^(⌘|Ctrl) S$/.test(t))).toBe(true);
    expect((await keysInSight()).some((t) => note.test(t))).toBe(true);

    await tree.getByRole("treeitem", { name: /^a\.do/ }).click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Rename F2" })).toBeVisible();
    expect(await keysInSight()).toContain("F2");
    await page.keyboard.press("Escape");
  }
});

test("the status bar's 'Not affiliated with StataCorp': in sight from 1200 px with the full sentence for screen readers and as its title, no link and no tab stop; at 1200 px the bar holds it beside the longest last run and every state's words without overflowing; none under 1200 px or on a phone", async ({
  page,
  isMobile,
}) => {
  await page.goto("?test=manual");
  await page.waitForFunction(() => "__dofile" in window);
  const note = statusBar(page).locator(".affiliation");

  if (isMobile) {
    await expect(statusBar(page)).toHaveCount(0);
    await expect(note).toHaveCount(0);
    await expect(page.getByText("Not affiliated with StataCorp")).toHaveCount(0);
    return;
  }

  const full = "Stata is a registered trademark of StataCorp LLC; dofile is not affiliated with StataCorp.";
  const bar = statusBar(page);
  const height = async () => (await bar.boundingBox())!.height;

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(note).toBeVisible();
  await expect(note.locator("[aria-hidden='true']")).toHaveText("Not affiliated with StataCorp");
  await expect(note.locator("[aria-hidden='true']")).toHaveAttribute("title", full);
  await expect(note.locator(".visually-hidden")).toHaveText(full);
  expect(await note.locator("a, button, [tabindex]").count()).toBe(0);
  const shown = await height();

  await page.setViewportSize({ width: 1199, height: 900 });
  await expect(note).toBeHidden();
  expect(await height()).toBe(shown);

  await page.setViewportSize({ width: 1200, height: 900 });
  await seedStatusBar(page, {
    persisted: false,
    memory: { heap_bytes: 4_096e6, data_bytes: 0 },
    lastRun: { kind: "file", path: "a.do", fresh_locals: true, rc: 9999, line: 9999, seconds: 3599 },
  });

  const t0 = Date.now() - 3_599_000;
  const run = { kind: "selection", path: "a.do", lines: [1234, 5678], fresh_locals: false };
  const lineup: EngineSeed[] = [
    { s: "ready" },
    { s: "starting-worker", stage: "packages", t0, done: {} },
    { s: "running", run, t0 },
    { s: "breaking", run, t0, resetAt: Date.now() + 5000 },
    { s: "waiting", run, t0 },
    { s: "declined" },
    { s: "failed-twice" },
  ];

  for (const st of lineup) {
    await showEngine(page, st);
    await expect(bar.locator("[data-state]")).toHaveAttribute("data-state", st.s);
    await expect(note).toBeVisible();

    const fit = await bar.evaluate((el) => {
      const cut = (e: Element | null) => !!e && e.scrollWidth > e.clientWidth;
      return {
        overflow: el.scrollWidth > el.clientWidth,
        state: cut(el.querySelector("[data-state]")),
        lastRun: cut(el.querySelector(".last-run")),
      };
    });

    expect(fit, st.s).toEqual({ overflow: false, state: false, lastRun: false });
    expect(await height(), st.s).toBe(shown);
    if (st.s === "ready")
      await expect(bar).toContainText(
        "Last run: whole file (started with no locals) · r(9999) at line 9999 · 59 min 59 s",
      );
  }
});
