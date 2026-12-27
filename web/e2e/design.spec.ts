// What a design must hold on the live pages, whatever they look like: no axe violation, no text in a weight that is not
// shipped, and every stop of the Tab key in sight. The states are seeded, so all but one need no engine.
import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";

import { LOCAL_SITE_URL } from "../scripts/urls.ts";
import { expect, isPhone, loadFonts, ready, run, settle, startEngine, test, unblocked } from "./fixtures.ts";
import type { PhoneView } from "./seed.ts";
import {
  addBanner,
  markDirty,
  openDialog,
  seedLastRun,
  seedLog,
  showEngine,
  showGraphFull,
  showPhoneView,
  showTabs,
} from "./seed.ts";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const SHIPPED: Record<string, number[]> = { "IBM Plex Sans": [400, 600], "IBM Plex Mono": [400, 700] };

test.beforeEach(({ browserName }, testInfo) => {
  test.skip(
    browserName === "firefox" || testInfo.project.name === "webkit",
    "the page's own styles and markup: once on a desktop and once on a phone",
  );
});

async function open(page: Page) {
  await page.goto("?test=manual&sample");
  await unblocked(page);
  await expect.poll(() => page.evaluate(() => window.__dofile.state.activeTab.value)).toBe("analysis.do");
  await loadFonts(page);
  await settle(page, { store: true });
}

const view = (page: Page, phoneView: PhoneView) => (isPhone(page) ? showPhoneView(page, phoneView) : Promise.resolve());
const row = (page: Page, name: RegExp) => page.getByRole("tree", { name: "Files" }).getByRole("treeitem", { name });

// rule: the elements it may name
const ACCEPTED: Record<string, string[]> = {
  "meta-viewport": ['meta[name="viewport"]'], // no pinch zoom, which steadies the phone's keyboard (docs/icebox.md, "Phone")
  "scrollable-region-focusable": [".cm-scroller"], // axe does not count the editable text in it as focusable
  region: [".menu"], // a menu lies over the page, and takes the focus from its button
  "target-size": [".renaming", ".rename-field"], // the row is no target while its name is a field
};

const axeProblems = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.flatMap(({ id, nodes }) =>
    nodes
      .map((n) => n.target.join(" "))
      .filter((target) => !ACCEPTED[id]?.includes(target))
      .map((target) => `${id}: ${target}`),
  );

/** The browser would draw a weight without its file by smearing another. */
const fontProblems = (page: Page) =>
  page.evaluate((shipped) => {
    const wrong = new Set<string>();
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      const el = node.parentElement!;
      if (!node.textContent!.trim() || el.closest("script, style, svg") || !el.checkVisibility()) continue;

      const { fontFamily, fontWeight, fontStyle } = getComputedStyle(el);
      const family = fontFamily.split(",")[0].replace(/["']/g, "").trim();
      if (shipped[family]?.includes(Number(fontWeight)) && fontStyle === "normal") continue;
      wrong.add(`${family} ${fontWeight} ${fontStyle}: ${el.tagName.toLowerCase()}.${el.className}`);
    }
    return [...wrong];
  }, SHIPPED);

async function problemsOf(page: Page): Promise<string[]> {
  const problems = await fontProblems(page);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await settle(page);
    problems.push(...(await axeProblems(page)).map((p) => `${colorScheme}: ${p}`));
  }
  return problems;
}

const analysis = { kind: "file", path: "analysis.do", fresh_locals: true } as const;
const failed = { ...analysis, rc: 111, line: 15, seconds: 0.38 };
const showFailedRun = async (page: Page) => {
  await seedLog(page, [
    { t: "runhead", run: analysis, first: true },
    { t: "text", runId: 1, text: ". regress wage agee\nvariable agee not found\nr(111);\n", end: failed },
  ]);
  await seedLastRun(page, failed);
  await view(page, "log");
};

const STATES: Record<string, (page: Page) => Promise<unknown>> = {
  "the sample": async () => {},
  "the files": (p) => view(p, "files"),
  "an empty log": (p) => view(p, "log"),
  "no data": (p) => view(p, "data"),
  "no results": (p) => view(p, "results"),
  "two tabs, one unsaved": async (p) => {
    await showTabs(
      p,
      [
        { path: "analysis.do", kind: "text", dirty: false },
        { path: "helpers.do", kind: "text", dirty: false },
      ],
      "helpers.do",
      "editor",
    );
    await markDirty(p, "helpers.do");
  },
  "a .dta tab": (p) => showTabs(p, [{ path: "data/wages.dta", kind: "dta", dirty: false }], "data/wages.dta", "editor"),
  "a failed run": showFailedRun,
  "Find in the log": async (p) => {
    await showFailedRun(p);
    await p.evaluate(() => {
      window.__dofile.state.findOpen.value = true;
    });
    await expect(p.locator(".findbar")).toBeVisible();
  },
  "renaming a file": async (p) => {
    await view(p, "files");
    await row(p, /^helpers\.do/).focus();
    await p.keyboard.press("F2");
    await expect(p.getByRole("textbox", { name: "New name for helpers.do" })).toBeFocused();
  },
  "a file's menu": async (p) => {
    await view(p, "files");
    await row(p, /^helpers\.do/).focus();
    await p.keyboard.press("Shift+F10");
    await expect(p.getByRole("menu")).toBeVisible();
  },
  "the More menu": async (p) => {
    await p.getByRole("banner").getByRole("button", { name: "More actions" }).click();
    await expect(p.getByRole("menu")).toBeVisible();
  },
  "the download question": (p) => showEngine(p, { s: "asking" }, { d: "download" }),
  "the download": (p) =>
    showEngine(p, { s: "downloading", received: 14.2e6, total: 48e6, t0: Date.now() }, { d: "download" }),
  "the clash question": (p) => openDialog(p, { d: "clash", path: "analysis.do", index: 1, total: 2 }),
  "the delete question": (p) => openDialog(p, { d: "delete", paths: ["helpers.do"] }),
  "the close question": (p) => openDialog(p, { d: "close-tab", path: "analysis.do" }),
  "the reset question": (p) => openDialog(p, { d: "reset" }),
  "the other tab's question": (p) => showEngine(p, { s: "other-tab-idle" }, { d: "other-tab" }),
  "the engine failed": (p) =>
    showEngine(p, { s: "failed", reason: "unknown", detail: "cause", message: "The engine did not start." }),
  "the storage banner": (p) => addBanner(p, { b: "storage" }),
  "the reset banner": async (p) => {
    await addBanner(p, { b: "reset", reason: "crash", kind: "crash", cause: "storage", run: null });
    await view(p, "log");
  },
  "the save-failed banner": (p) =>
    addBanner(p, { b: "save-failed", path: "analysis.do", message: "The disk is full." }),
  "the run-changed banner": (p) => addBanner(p, { b: "run-changed", path: "analysis.do" }),
};

for (const [name, show] of Object.entries(STATES))
  test(`axe and the fonts, light and dark: ${name}`, async ({ page }) => {
    await open(page);
    await show(page);
    expect(await problemsOf(page)).toEqual([]);
  });

const REGRESSION = "use data/wages, clear\nregress wage age educ female\nscatter wage educ\n";

async function ranRegression(page: Page) {
  await page.goto("?test&sample");
  await startEngine(page);
  await ready(page);
  await loadFonts(page);
  await run(page, REGRESSION);
}

test("axe and the fonts: a run's log, results, data and graph, and an open .dta file, light and dark", async ({
  page,
}) => {
  await ranRegression(page);

  await view(page, "log");
  expect.soft(await problemsOf(page), "the log").toEqual([]);

  for (const tab of ["Results", "Data"] as const) {
    if (isPhone(page)) {
      await showPhoneView(page, tab === "Data" ? "data" : "results");
    } else {
      await page.getByRole("tab", { name: tab, exact: true }).click();
    }
    await expect(page.getByRole("table").first()).toBeVisible();
    expect.soft(await problemsOf(page), tab).toEqual([]);
  }

  await showTabs(page, [{ path: "data/wages.dta", kind: "dta", dirty: false }], "data/wages.dta", "editor");
  await expect(page.locator(".dta-view tbody tr").first()).toBeVisible();
  expect.soft(await problemsOf(page), "the .dta file").toEqual([]);

  await showGraphFull(page);
  expect.soft(await problemsOf(page), "the full-size graph").toEqual([]);
});

test("the fonts of the landing and commands pages", async ({ page }) => {
  for (const url of [LOCAL_SITE_URL, `${LOCAL_SITE_URL}commands/`]) {
    await page.goto(url);
    await loadFonts(page);
    expect(await fontProblems(page), url).toEqual([]);
  }
});

/** Presses Tab until the focus comes back to a stop it had, and lists the stops a sighted visitor could not see. */
async function tabStops(page: Page): Promise<{ stops: string[]; hidden: string[] }> {
  const stops: string[] = [];
  const hidden: string[] = [];
  const walked = await page.evaluateHandle(() => new WeakSet<Element>());
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  for (;;) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate((walked) => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body || walked.has(el)) return null;
      walked.add(el);

      const box = el.getBoundingClientRect();
      const drawn = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      const name = el.getAttribute("aria-label") || el.textContent!.trim().slice(0, 40);
      return {
        name: `${el.tagName.toLowerCase()} "${name}"`,
        inSight: box.width >= 4 && box.height >= 4 && !!drawn && el.contains(drawn),
      };
    }, walked);
    if (!stop) return { stops, hidden };
    stops.push(stop.name);
    if (!stop.inSight) hidden.push(stop.name);
  }
}

for (const [width, least] of [
  [1440, 12],
  [390, 5],
])
  test(`Tab stops only where a visitor can see it, at ${width} px: the editor, a banner with Find in the log, the landing and commands pages`, async ({
    page,
    browserName,
  }) => {
    test.skip(browserName === "webkit", "Safari's Tab skips the buttons unless a system setting is on");
    await page.setViewportSize({ width, height: 900 });

    await open(page);
    const start = await tabStops(page);
    expect(start.hidden, `of ${start.stops.join(" | ")}`).toEqual([]);
    expect(start.stops.length).toBeGreaterThanOrEqual(least);

    await addBanner(page, { b: "storage" });
    await STATES["Find in the log"](page);
    expect((await tabStops(page)).hidden, "with a banner, and Find open").toEqual([]);

    for (const path of ["", "commands/"]) {
      await page.goto(LOCAL_SITE_URL + path);
      const site = await tabStops(page);
      expect(site.hidden, `/${path}`).toEqual([]);
      expect(site.stops.length).toBeGreaterThanOrEqual(5);
    }
  });
