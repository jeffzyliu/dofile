// With `?test=manual` the machine stays in `none`, and a test sets the `engine` signal to show a state that is hard to
// reach. So most of these test what is drawn, not the machine (test/machine.test.ts).
import type { Locator, Page } from "@playwright/test";

import {
  bannerOf,
  engineState,
  expect,
  isPhone,
  putFiles,
  ready,
  retryFirstGoto,
  settle,
  startEngine,
  statusBar,
  test,
  toastOf,
  toolbarOf,
  twoFrames,
  unblocked,
} from "./fixtures.ts";
import type { Banner, EngineSeed, PhoneView } from "./seed.ts";
import {
  addBanner,
  clearToast,
  closeDialog,
  dismissBanner,
  seedLog,
  showEngine,
  showPhoneView,
  showTabs,
} from "./seed.ts";

const inEditor = (page: Page) => page.evaluate(() => Boolean(document.activeElement?.closest("[data-editor]")));

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (e) => console.log(`page error: ${e.message}`));
  await page.goto("?test=manual");
  await expect.poll(() => engineState(page)).toBe("none");
});

async function showLogWithHelp(page: Page) {
  await seedLog(page, [
    { t: "head" },
    {
      t: "text",
      runId: 1,
      text: '. summarize sex\nsex not found\n  → "sex" is not a variable.\n    Learn more: help summarize\nr(111);\n',
      end: { kind: "command", fresh_locals: false, rc: 111, line: null, seconds: 0.1 },
    },
  ]);
  if (isPhone(page)) await page.getByRole("tablist", { name: "Views" }).getByRole("tab", { name: "Log" }).click();
}

test("no engine: the banner brings the prompt back; Not now leads to the banner again", async ({ page }) => {
  await showEngine(page, { s: "declined" });
  const banner = bannerOf(page, "The engine isn't downloaded.");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("You can open, edit, upload and download files; running code needs the engine");
  await expect(banner.getByRole("button", { name: "Start engine" })).toBeVisible();

  await banner.getByRole("button", { name: "Start engine" }).click();
  await expect.poll(() => engineState(page)).toBe("asking");

  const prompt = page.getByRole("dialog", { name: "Download the engine?" });
  await expect(prompt).toBeVisible();

  await expect(prompt.getByRole("button", { name: /^Download/ })).toBeFocused();

  await prompt.getByRole("button", { name: "Not now" }).click();
  await expect.poll(() => engineState(page)).toBe("declined");
  await expect(prompt).toHaveCount(0);
  await expect(bannerOf(page, "The engine isn't downloaded.")).toBeVisible();

  await expect.poll(() => inEditor(page)).toBe(true);
});

test("the progress dialog: the download with its time and bytes, then the stages with their times", async ({
  page,
}) => {
  await showEngine(page, { s: "downloading", received: 14.2e6, total: 48e6, t0: Date.now() - 6000 }, { d: "download" });

  const dlg = page.getByRole("dialog", { name: "Getting the engine ready" });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByText("Downloading", { exact: true })).toBeVisible();
  await expect(dlg.getByText(/^14\.2 of 48 MB · \d+ s$/)).toBeVisible();

  const bar = dlg.getByRole("progressbar", { name: "Download" });
  await expect(bar).toHaveAttribute("aria-valuetext", /^Downloading the engine, step 1 of 5$/);
  await expect(dlg.getByRole("button", { name: "Stop download" })).toBeVisible();
  await expect(dlg.getByRole("listitem")).toHaveCount(5);
  await expect(dlg.locator(".stages li.now .when")).toHaveText("14.2 of 48 MB");

  await showEngine(page, {
    s: "starting-worker",
    stage: "files",
    t0: Date.now() - 2000,
    done: { download: 7.1, unpack: 0.9, python: 0.1 },
  });

  await expect(dlg.getByRole("progressbar")).toHaveCount(0);
  await expect(dlg.locator("b", { hasText: "Loading your files" })).toBeVisible();
  await expect(dlg.getByText(/^step 4 of 5 · \d+(\.\d)? s$/)).toBeVisible();
  await expect(dlg.locator(".stages li.done")).toHaveCount(3);
  await expect(dlg.locator(".stages li.done .when").nth(0)).toContainText("7.1 s");
  await expect(dlg.locator(".stages li.done .when").nth(1)).toHaveText("0.9 s");
  await expect(dlg.getByRole("button", { name: "Stop download" })).toHaveCount(0);

  await dlg.getByRole("button", { name: "Edit files while it loads" }).click();
  await expect(dlg).toHaveCount(0);
});

test("a start that hangs: the dialog, and the banner once it is closed, say it is slow and offer a reload; both go when the start moves on", async ({
  page,
}) => {
  const stage = (name: string, agoMs: number) => ({
    s: "starting-worker" as const,
    stage: name,
    t0: Date.now() - agoMs,
    done: { download: 7.1 },
  });
  const words =
    "The engine is taking longer than usual to start. You can keep waiting, or reload the page to try again.";
  await showEngine(page, stage("python", 61_000), { d: "download" });

  const dlg = page.getByRole("dialog", { name: "Getting the engine ready" });
  await expect(dlg).toContainText(words);
  await expect(dlg.getByRole("button", { name: "Reload the page" })).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Edit files while it loads" })).toBeFocused();
  await dlg.getByRole("button", { name: "Edit files while it loads" }).click();

  if (isPhone(page)) await page.getByRole("tablist", { name: "Views" }).getByRole("tab", { name: "Editor" }).click();
  const banner = page.locator('.banners[data-place="editor"]');
  await expect(banner).toContainText(words);
  await expect(banner.getByRole("button", { name: "Reload the page" })).toBeVisible();

  await showEngine(page, stage("files", 0));
  await expect(banner).not.toContainText(words);
});

test("another tab: the take-over button is aria-disabled while it is in progress, with the same label", async ({
  page,
}) => {
  await showEngine(page, { s: "other-tab-idle" }, { d: "other-tab" });
  const dlg = page.getByRole("alertdialog", { name: "dofile is open in another tab" });
  const use = dlg.getByRole("button", { name: "Use dofile in this tab" });
  await expect(dlg.getByRole("button", { name: "Close editor" })).toBeFocused();
  await expect(use).not.toHaveAttribute("aria-disabled", "true");

  await showEngine(page, { s: "other-tab-taking" });
  await expect(use).toHaveAttribute("aria-disabled", "true");
  await expect(use).toHaveClass(/\boff\b/);
  await expect(use).toHaveText("Use dofile in this tab");

  const before = await page.evaluate(() => window.__dofile.drops().length);

  // force: Playwright won't click an aria-disabled button
  await use.click({ force: true });
  expect(await page.evaluate(() => window.__dofile.drops().length)).toBe(before);
});

test("a second tab: Start engine goes into the take-over dialog, never straight to a start; the dialog's button takes over", async ({
  page,
  context,
}) => {
  const second = await context.newPage();
  retryFirstGoto(second);
  await second.goto("?test=manual");

  await expect.poll(() => engineState(second)).toBe("other-tab-idle");
  const dlg = second.getByRole("alertdialog", { name: "dofile is open in another tab" });
  await expect(dlg).toBeVisible();

  await closeDialog(second);
  await expect(dlg).toHaveCount(0);

  if (isPhone(second)) await second.getByRole("tablist", { name: "Views" }).getByRole("tab", { name: "Log" }).click();
  const field = second.getByRole("textbox", { name: "Command" });
  await expect(field).toBeDisabled();
  await expect(field).toHaveAttribute("placeholder", "Start the engine to run code");
  await second.locator(".cmdline").getByRole("button", { name: "Start engine" }).click();

  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Close editor" })).toBeFocused();
  expect(await engineState(second)).toBe("other-tab-idle");
  expect(await engineState(page)).toBe("none");
  expect(await second.evaluate(() => window.__dofile.drops())).toEqual([]);

  await dlg.getByRole("button", { name: "Use dofile in this tab" }).click();

  await expect.poll(() => engineState(second)).toBe("none");
  await expect.poll(() => engineState(page)).toBe("other-tab-idle");
  await expect(dlg).toHaveCount(0);
  await second.close();
});

test("where nothing can start the engine from the page (a failed start that needs a reload or another browser, failed twice, a take-over in progress): the command line and its Start engine are off, and say so; the help link's toast says the engine isn't running", async ({
  page,
}) => {
  await showLogWithHelp(page);
  const field = page.getByRole("textbox", { name: "Command" });
  const start = page.locator(".cmdline").getByRole("button", { name: "Start engine" });
  const help = page.getByRole("log", { name: "Log" }).getByRole("button", { name: "help summarize" });
  const toast = toastOf(page);
  const clear = () => clearToast(page);
  const failed = (reason: string) => ({ s: "failed" as const, reason, detail: "cause", message: "words" });
  const cases: [string, EngineSeed][] = [
    ["failed, updated", failed("updated")],
    ["failed, no-wasm", failed("no-wasm")],
    ["failed-twice", { s: "failed-twice", reason: "memory", detail: "cause", message: "words" }],
    ["other-tab-taking", { s: "other-tab-taking" }],
  ];

  for (const [name, st] of cases) {
    await showEngine(page, st);

    await expect(field, name).toHaveAttribute("aria-disabled", "true");
    await expect(field, name).not.toHaveAttribute("disabled");
    await expect(field, name).toHaveJSProperty("readOnly", true);
    await expect(field, name).toHaveAttribute("placeholder", "The engine isn't running");
    await expect(start, name).toHaveAttribute("aria-disabled", "true");
    await expect(start, name).toHaveClass(/\boff\b/);
    await expect(start, name).not.toHaveAttribute("disabled");
    await expect(page.getByRole("button", { name: "Run command" })).toHaveCount(0);

    await clear();

    await start.click({ force: true });
    await expect(toast, name).toHaveText("The engine isn't running");
    await clear();
    await help.click({ force: true });
    await expect(toast, name).toHaveText("The engine isn't running: can't see help summarize");

    await clear();
    await field.focus();
    await page.keyboard.press("Enter");
    await expect(toast, name).toHaveText("The engine isn't running");
    await expect(field).toBeFocused();
  }

  expect(await page.evaluate(() => window.__dofile.drops())).toEqual([]);
  expect(await page.evaluate(() => window.__dofile.state.history.value)).toEqual([]);

  await showEngine(page, failed("download"));
  await expect(field).toHaveAttribute("placeholder", "Start the engine to run code");
  await expect(start).not.toHaveAttribute("aria-disabled", "true");
  await clear();
  await help.click({ force: true });
  await expect(toast).toHaveText("Start the engine to see help summarize");
});

test("the phone's command line at 320 px with no engine: the hint shows whole beside Start engine, and the row is no wider than the page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await showEngine(page, { s: "declined" });
  await page.getByRole("tablist", { name: "Views" }).getByRole("tab", { name: "Log" }).click();
  const field = page.getByRole("textbox", { name: "Command" });
  await expect(field).toHaveAttribute("placeholder", "Start the engine to run code");
  await expect(page.locator(".cmdline").getByRole("button", { name: "Start engine" })).toBeVisible();

  const room = await field.evaluate((el: HTMLInputElement) => {
    const c = document.createElement("canvas").getContext("2d")!;
    const hint = getComputedStyle(el, "::placeholder");
    const box = getComputedStyle(el);
    c.font = `${hint.fontStyle} ${hint.fontWeight} ${hint.fontSize} ${hint.fontFamily}`;

    const line = document.querySelector(".cmdline")!;
    return {
      hint: c.measureText(el.placeholder).width,
      field: el.clientWidth - Number.parseFloat(box.paddingLeft) - Number.parseFloat(box.paddingRight),
      over: line.scrollWidth - line.clientWidth,
      page: document.scrollingElement!.scrollWidth,
    };
  });

  expect(room.hint).toBeGreaterThan(50);
  expect(room.hint, `the hint (${room.hint} px) in the field (${room.field} px)`).toBeLessThanOrEqual(room.field);
  expect(room.over).toBeLessThanOrEqual(0);
  expect(room.page).toBe(320);
});

test("a failed start: the words and the first action follow the reason", async ({ page }) => {
  const cases: [string, string, string[]][] = [
    ["no-wasm", "no WebAssembly support", ["Browsers that work"]],
    ["download", "didn't download completely", ["Try again"]],
    ["memory", "wasn't enough memory", ["Try again"]],
    ["updated", "newer version", ["Reload the page"]],
    ["unknown", "Something went wrong", ["Try again", "Reload the page"]],
  ];

  for (const [reason, words, actions] of cases) {
    await showEngine(page, { s: "failed", reason, detail: "cause", message: `This browser: ${words}.` });
    const banner = bannerOf(page, "The engine didn't start.");
    await expect(banner, reason).toBeVisible();

    await expect(page.getByRole("alert"), "the live region says it once; the banner is no alert (C 5)").toHaveCount(0);
    await expect(banner).toContainText(words);
    await expect(banner).toContainText("Your files are safe: you can still edit and download them.");
    await expect(banner).not.toContainText("cause");

    for (const a of actions)
      await expect(banner.getByRole(a === "Browsers that work" ? "link" : "button", { name: a })).toBeVisible();
    if (reason === "no-wasm") await expect(banner.getByRole("button", { name: "Try again" })).toHaveCount(0);
    await expect(banner.getByRole("button", { name: "Download all (.zip)" })).toBeVisible();
  }

  await showEngine(page, { s: "failed-twice", reason: "memory", detail: "x", message: "x" });
  const twice = bannerOf(page, "The engine stopped after failing twice");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(twice).toContainText("(out of memory)");

  await expect(twice).toContainText("Your files are safe: you can still edit and download them.");
  await expect(twice.getByRole("button", { name: "Reload the page" })).toBeVisible();
  await expect(twice.getByRole("button", { name: "Download all (.zip)" })).toBeVisible();
});

test("Download all in the failure banner is off while the store has no file, and on once it has one", async ({
  page,
}) => {
  // the store answers once the engine lock has; a new context's store is empty
  await unblocked(page);
  expect(await page.evaluate(() => window.__dofile.state.files.value.length)).toBe(0);

  await showEngine(page, { s: "failed", reason: "download", detail: "", message: "x" });
  const button = bannerOf(page).getByRole("button", { name: "Download all (.zip)" });
  await expect(button).toBeDisabled();
  await page.evaluate(() => window.__dofile.store.write("a.do", new TextEncoder().encode("display 1\n")));
  await expect(button).toBeEnabled();
});

test("Reset during a run always asks, even before the run has any data or results", async ({ page }) => {
  await showEngine(page, { s: "running", run: { kind: "file", path: "a.do", fresh_locals: true }, t0: Date.now() });

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Reset the engine…" }).click();
  const dlg = page.getByRole("alertdialog", { name: "Reset the engine?" });
  await expect(dlg).toBeVisible();

  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(dlg).toHaveCount(0);
});

test("a banner that goes with the focus in it hands the focus on: the editor, or More actions when it is hidden", async ({
  page,
}) => {
  const phone = isPhone(page);

  if (phone) await showPhoneView(page, "log");
  const more = page.getByRole("button", { name: "More actions" });

  const handedOn = async () => {
    if (phone) {
      await expect(more).toBeFocused();
    } else {
      await expect.poll(() => inEditor(page)).toBe(true);
    }
  };
  const run = { kind: "command", fresh_locals: false };

  await showEngine(page, { s: "breaking", run, t0: Date.now() - 9000, resetAt: Date.now() + 3000 });
  const wait = page.getByRole("button", { name: "Don't reset: wait for it" });
  await expect(wait).toBeFocused();

  await showEngine(page, { s: "ready" });
  await expect(wait).toHaveCount(0);
  await handedOn();

  await addBanner(page, { b: "reset", reason: "reset by you", kind: "user", cause: null, run: null });
  const dismiss = bannerOf(page, "You reset the engine.").getByRole("button", { name: "Dismiss" });
  await dismiss.focus(); // by keyboard: a click does not focus a button in Safari
  await page.keyboard.press("Enter");
  await expect(dismiss).toHaveCount(0);
  await handedOn();
});

test("the editor's and the Files pane's banners hand the focus on too: save-failed, run-changed (Dismiss, Reload from the run), not-text", async ({
  page,
}) => {
  const phone = isPhone(page);
  const more = page.getByRole("button", { name: "More actions" });

  const cases: { banner: Banner; words: string; button?: string; view?: PhoneView }[] = [
    { banner: { b: "save-failed", path: "a.do", message: "the disk is full" }, words: "a.do couldn't be saved" },
    { banner: { b: "run-changed", path: "t.csv" }, words: "The run changed t.csv." },
    { banner: { b: "run-changed", path: "t.csv" }, words: "The run changed t.csv.", button: "Reload from the run" },
    {
      banner: { b: "run-changed", path: "t.csv", by: "other-tab" },
      words: "Another tab changed t.csv.",
      button: "Reload the saved file",
    },
    { banner: { b: "not-text", path: "s.xlsx" }, words: "s.xlsx can't be opened in the editor.", view: "files" },
  ];

  for (const { banner, words, button = "Dismiss", view = "editor" } of cases) {
    if (phone) await showPhoneView(page, view);
    await addBanner(page, banner);
    const press = bannerOf(page, words).getByRole("button", { name: button });
    await press.focus();
    await page.keyboard.press("Enter");
    await expect(press).toHaveCount(0);

    if (phone && view !== "editor") {
      await expect(more, `${banner.b}: ${button}`).toBeFocused();
    } else {
      await expect.poll(() => inEditor(page), `${banner.b}: ${button}`).toBe(true);
    }
  }
});

test("a Reload that finds the file is no longer text: the banner stays in other words with no Reload, and the focus goes to the editor", async ({
  page,
}) => {
  await showTabs(page, [{ path: "t.csv", kind: "text", dirty: true }], "t.csv", "editor");
  await putFiles(page, { "t.csv": [0xff, 0xfe] });
  await addBanner(page, { b: "run-changed", path: "t.csv" });

  const reload = bannerOf(page, "The run changed t.csv.").getByRole("button", { name: "Reload from the run" });
  await reload.focus();
  await page.keyboard.press("Enter");

  // on a phone every view draws the banner; the hidden views' copies are display: none
  const words = "The run changed t.csv, and it is no longer text.";
  await expect(page.locator(".banner:visible", { hasText: words })).toBeVisible();
  await expect(reload).toHaveCount(0);
  await expect.poll(() => inEditor(page)).toBe(true);
});

test("the storage, store-failed and download-failed banners hand the focus on too, dismissed by keyboard", async ({
  page,
}) => {
  const phone = isPhone(page);
  const more = page.getByRole("button", { name: "More actions" });

  const cases: { banner: Banner; words: string; view: PhoneView }[] = [
    { banner: { b: "store-failed", cause: "open" }, words: "Your files couldn't be opened:", view: "log" },
    { banner: { b: "storage" }, words: "This browser may clear your files", view: "editor" },
    { banner: { b: "download-failed" }, words: "Your files couldn't be downloaded.", view: "log" },
  ];

  for (const { banner, words, view } of cases) {
    if (phone) await showPhoneView(page, view);
    await addBanner(page, banner);

    const dismiss = page.locator(".banner:visible", { hasText: words }).getByRole("button", { name: "Dismiss" });
    await dismiss.focus();
    await page.keyboard.press("Enter");
    await expect(dismiss).toHaveCount(0);
    if (phone && view !== "editor") {
      await expect(more, banner.b).toBeFocused();
    } else {
      await expect.poll(() => inEditor(page), banner.b).toBe(true);
    }
  }
});

test("a dialog whose opener has left the page gives the focus to the editor, or More actions, not to the page", async ({
  page,
}) => {
  const phone = isPhone(page);
  if (phone) await showPhoneView(page, "log");
  const run = { kind: "command", fresh_locals: false };
  await showEngine(page, { s: "breaking", run, t0: Date.now() - 9000, resetAt: Date.now() + 3000 });
  await expect(page.getByRole("button", { name: "Don't reset: wait for it" })).toBeFocused();

  await showEngine(page, { s: "other-tab-idle" }, { d: "other-tab" });
  const dlg = page.getByRole("alertdialog", { name: "dofile is open in another tab" });
  await expect(dlg.getByRole("button", { name: "Close editor" })).toBeFocused();

  await closeDialog(page);
  await showEngine(page, { s: "none" });
  await expect(dlg).toHaveCount(0);

  if (phone) {
    await expect(page.getByRole("button", { name: "More actions" })).toBeFocused();
  } else {
    await expect.poll(() => inEditor(page)).toBe(true);
  }
});

test("with a .dta tab active, a banner that goes with the focus hands it to that tab, in one move", async ({
  page,
}) => {
  test.skip(isPhone(page), "a phone's banner sits on the Log view, where the Editor view's tab is hidden");

  await unblocked(page);
  await page.evaluate(() => window.__dofile.store.write("d.dta", new TextEncoder().encode("not read here")));

  await page
    .getByRole("tree", { name: "Files" })
    .getByRole("treeitem", { name: /^d\.dta/ })
    .click();

  const tab = page.getByRole("tablist", { name: "Open files" }).getByRole("tab", { name: /^d\.dta/ });
  await expect(tab).toHaveAttribute("aria-selected", "true");

  await addBanner(page, { b: "reset", reason: "reset by you", kind: "user", cause: null, run: null });
  const dismiss = bannerOf(page, "You reset the engine.").getByRole("button", { name: "Dismiss" });
  await dismiss.focus();

  await page.evaluate(() => {
    const seen: string[] = [];
    (window as any).__focused = seen;
    document.addEventListener("focusin", (e) =>
      seen.push((e.target as Element).getAttribute("role") ?? (e.target as Element).tagName),
    );
  });

  await page.keyboard.press("Enter");
  await expect(tab).toBeFocused();

  expect(await page.evaluate(() => (window as any).__focused)).toEqual(["tab"]);
});

test("from the stopping banner to the waiting banner the focus goes straight across, never through the editor", async ({
  page,
}) => {
  if (isPhone(page)) await showPhoneView(page, "log");
  const run = { kind: "command", fresh_locals: false };
  await showEngine(page, { s: "breaking", run, t0: Date.now() - 9000, resetAt: Date.now() + 3000 });
  await expect(page.getByRole("button", { name: "Don't reset: wait for it" })).toBeFocused();

  await page.evaluate(() => {
    const seen: string[] = [];
    (window as any).__focused = seen;
    document.addEventListener("focusin", (e) => {
      const t = e.target as Element;
      seen.push(
        t.closest("[data-editor]")
          ? "editor"
          : t.closest(".banner")
            ? "banner"
            : (t.getAttribute("aria-label") ?? t.tagName),
      );
    });
  });

  await showEngine(page, { s: "waiting", run, t0: Date.now() - 9000 });
  const waiting = bannerOf(page, "Waiting for this command to end.");
  await expect(waiting).toBeFocused();
  await twoFrames(page);
  await expect(waiting).toBeFocused();
  expect(await page.evaluate(() => (window as any).__focused)).toEqual(["banner"]);
});

test("the banners above the log: running, stopping (focus on Don't reset), waiting (takes the focus)", async ({
  page,
}) => {
  if (isPhone(page)) await showPhoneView(page, "log");
  const run = { kind: "selection", lines: [14, 15], fresh_locals: false };
  await showEngine(page, { s: "running", run, t0: Date.now() - 3400 });
  const running = bannerOf(page, "Running lines 14–15");
  await expect(running).toBeVisible();
  await expect(running).toContainText("Break stops between commands.");
  await expect(running).toContainText("the data in memory is lost");

  await showEngine(page, { s: "breaking", run, t0: Date.now() - 9000, resetAt: Date.now() + 3000 });
  const stopping = bannerOf(page, "Stopping…");
  await expect(stopping).toBeVisible();
  await expect(stopping).toContainText("This command can't stop until it ends.");
  await expect(stopping).toContainText(/In [23] s the engine is reset:/);
  await expect(stopping.getByRole("button", { name: "Don't reset: wait for it" })).toBeFocused();

  await showEngine(page, { s: "breaking", run, t0: Date.now() - 9000, resetAt: Date.now() + 4500 });
  await expect(stopping).toBeVisible();
  await expect(stopping.getByRole("button")).toHaveCount(0);

  await showEngine(page, { s: "waiting", run, t0: Date.now() - 9000 });
  const waiting = bannerOf(page, "Waiting for this command to end.");
  await expect(waiting).toBeVisible();
  await expect(waiting).toBeFocused();
  await expect(waiting).toHaveAttribute("tabindex", "-1");
});

// A fake clock, so that the page's one clock is read between its ticks, not across them.
test("one clock: the Break pill, the status bar and the banners agree, and Stopping… shows from the press", async ({
  page,
}) => {
  const T = 1_900_000_000_000;
  await page.clock.install({ time: T });
  await page.clock.pauseAt(T + 60_000);
  const at = T + 60_000;

  if (isPhone(page)) await showPhoneView(page, "log");
  const run = { kind: "selection", lines: [14, 15], fresh_locals: false };
  const pill = page.locator(".btn.stop.pill .label:not([aria-hidden]) .pill-time");
  const status = statusBar(page).locator('[data-state="running"]');
  const banner = bannerOf(page, "Running lines 14–15");
  const fmt = (ms: number) => (ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 1000)} s`);

  await showEngine(page, { s: "running", run, t0: at - 9000 });
  for (let k = 0; k <= 50; k++) {
    const t = fmt(9000 + 100 * k);
    await expect(banner.locator("b").first()).toHaveText(t);
    if (isPhone(page)) {
      await expect(pill).toHaveText(t);
    } else {
      await expect(status).toHaveText(new RegExp(`· ${t.replace(".", "\\.")}$`));
    }
    await page.clock.runFor(100);
  }

  const pressed = at + 5100;
  await showEngine(page, { s: "breaking", run, t0: pressed - 20_000, resetAt: pressed + 5000 });
  const stopping = bannerOf(page, "Stopping…");
  const breakBtn = page.getByRole("button", { name: "Stopping…" });
  const keep = stopping.getByRole("button", { name: "Don't reset: wait for it" });

  for (let k = 0; k <= 40; k++) {
    const left = Math.ceil((5000 - 100 * k) / 1000);
    await expect(stopping).toBeVisible();
    await expect(breakBtn).toBeVisible();
    await expect(stopping).toContainText(
      left > 0 ? `In ${left} s the engine is reset:` : "The engine is being reset now:",
    );
    if (!isPhone(page)) {
      await expect(statusBar(page)).toContainText(`resets in ${left} s`);

      await expect(statusBar(page)).toContainText(` ${fmt(20_000 + 100 * k)}`);
    }
    if (k < 10) {
      await expect(keep).toHaveCount(0);
    } else if (k > 10) {
      await expect(keep).toBeFocused();
    }

    await page.clock.runFor(100);
  }

  await showEngine(page, { s: "ready" });
  await expect(stopping).toHaveCount(0);
  await expect(breakBtn).toHaveCount(0);
});

test("the storage, store-failed, reset and download-failed banners", async ({ page }) => {
  await addBanner(page, { b: "store-failed", cause: "open" });

  const store = page.locator(".banner:visible", { hasText: "Your files couldn't be opened:" });
  await expect(store).toContainText(
    "Your files couldn't be opened: the browser refused to store them. Reload the page to try again.",
  );
  await expect(store.getByRole("button", { name: "Reload the page" })).toBeVisible();

  await store.getByRole("button", { name: "Dismiss" }).click();
  await expect(store).toHaveCount(0);

  await addBanner(page, { b: "store-failed", cause: "copy" });
  const copy = page.locator(".banner:visible", { hasText: "Your files couldn't be loaded into the engine." });
  await expect(copy).toContainText("Your files couldn't be loaded into the engine. Reload the page to try again.");
  await expect(copy).not.toContainText("refused");
  await expect(copy.getByRole("button", { name: "Reload the page" })).toBeVisible();

  await copy.getByRole("button", { name: "Dismiss" }).click();
  await expect(copy).toHaveCount(0);

  await addBanner(page, { b: "storage" });
  await addBanner(page, { b: "download-failed" });

  const storage = bannerOf(page, "This browser may clear your files");
  await expect(storage).toContainText("when it needs space. Download all to keep a copy.");
  await expect(storage.getByRole("button", { name: "Download all (.zip)" })).toBeVisible();

  const failed = bannerOf(page, "Your files couldn't be downloaded.");
  await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
  await failed.getByRole("button", { name: "Dismiss" }).click();
  await expect(failed).toHaveCount(0);
  await storage.getByRole("button", { name: "Dismiss" }).click();
  await expect(storage).toHaveCount(0);

  if (isPhone(page)) await showPhoneView(page, "log");
  await addBanner(page, {
    b: "reset",
    reason: "the code did not stop at Break",
    kind: "break",
    cause: null,
    run: null,
  });
  const reset = bannerOf(page, "The engine was reset:");
  await expect(reset).toContainText("The engine was reset: the code did not stop at Break.");
  await expect(reset).toContainText("The data in memory is lost; your files are kept.");

  await expect(reset.getByRole("button", { name: "Run the file again" })).toHaveCount(0);

  await addBanner(page, {
    b: "reset",
    reason: "the code did not stop at Break",
    kind: "break",
    cause: null,
    run: { kind: "file", path: "gone.do", fresh_locals: true },
  });
  await expect(reset.getByRole("button", { name: "Run the file again" })).toBeDisabled();

  await reset.getByRole("button", { name: "Dismiss" }).click();
  await expect(reset).toHaveCount(0);
});

test("Reset asks once anything has run on the engine (data, a global, a scalar); Cancel keeps it; Reset clears it and the banner says so", async ({
  page,
}) => {
  await page.goto("?test");
  await startEngine(page);
  await ready(page);

  const more = async () => {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Reset the engine…" }).click();
  };

  const r = await page.evaluate(() => window.__dofile.run("set obs 5\ngen x = _n\nscalar k = 3"));
  expect(r?.rc, r?.log).toBe(0);

  await more();
  const dlg = page.getByRole("alertdialog", { name: "Reset the engine?" });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText("Your files are kept.");
  await expect(dlg.getByRole("button", { name: "Cancel" })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
  expect(await engineState(page)).toBe("ready");

  await more();
  await dlg.getByRole("button", { name: "Reset" }).click();
  await expect(dlg).toHaveCount(0);
  if (isPhone(page)) await showPhoneView(page, "log");
  const banner = bannerOf(page, "You reset the engine.");
  await expect(banner).toBeVisible();
  await ready(page);
  expect(
    await page.evaluate(() => {
      const data = window.__dofile.state.data.value;
      return data && "nobs" in data ? data.nobs : 0;
    }),
  ).toBe(0);

  await dismissBanner(page, { b: "reset" });
  await more();
  await expect(dlg).toHaveCount(0);
  await expect.poll(() => engineState(page)).not.toBe("ready");
  await expect(bannerOf(page, "You reset the engine.")).toBeVisible();

  await ready(page);

  expect(await page.evaluate(() => window.__dofile.state.engineRuns.value)).toBe(0);
  expect((await page.evaluate(() => window.__dofile.run("global g hello\nscalar k = 3")))?.rc).toBe(0);
  expect(
    await page.evaluate(() => {
      const data = window.__dofile.state.data.value;
      return data && "nobs" in data ? data.nobs : 0;
    }),
  ).toBe(0);

  const res = await page.evaluate(() => window.__dofile.state.results.value);
  for (const k of ["e", "r"] as const) {
    const r = res?.[k] ?? { scalars: {}, macros: {}, matrices: {} };

    expect(Object.keys({ ...r.scalars, ...r.macros, ...r.matrices }), k).toEqual([]);
  }

  await more();
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(dlg).toHaveCount(0);
  expect(await engineState(page)).toBe("ready");

  expect((await page.evaluate(() => window.__dofile.run('display "$g"')))?.rc).toBe(0);

  await page.evaluate(() => window.__dofile.store.write("again.do", new TextEncoder().encode("display 40+2\n")));
  await page.evaluate(() => window.__dofile.store.write("other.do", new TextEncoder().encode("display 7\n")));

  for (const name of ["again.do", "other.do"]) {
    if (isPhone(page)) await page.getByRole("tablist", { name: "Views" }).getByRole("tab", { name: "Files" }).click();
    await page
      .getByRole("tree", { name: "Files" })
      .getByRole("treeitem", { name: new RegExp(`^${name.replace(".", "\\.")}`) })
      .click();
    await expect(page.locator(".cm-content")).toHaveAttribute("aria-label", `Editor: ${name}`);
  }

  await dismissBanner(page, { b: "reset" });
  await addBanner(page, {
    b: "reset",
    reason: "reset by you",
    kind: "user",
    cause: null,
    run: { kind: "file", path: "again.do", fresh_locals: true },
  });

  if (isPhone(page)) await showPhoneView(page, "log");
  const asked = bannerOf(page, "You reset the engine.");
  await expect(asked).toBeVisible();
  await expect(asked.getByRole("button", { name: "Run the file again" })).toHaveCount(0);

  await addBanner(page, {
    b: "reset",
    reason: "the code did not stop at Break",
    kind: "break",
    cause: null,
    run: { kind: "file", path: "again.do", fresh_locals: true },
  });
  const again = bannerOf(page, "The engine was reset:");

  await addBanner(page, {
    b: "reset",
    reason: "the code did not stop at Break",
    kind: "break",
    cause: null,
    run: { kind: "file", path: "closed.do", fresh_locals: true },
  });
  await expect(again.getByRole("button", { name: "Run the file again" })).toBeDisabled();

  await addBanner(page, {
    b: "reset",
    reason: "the code did not stop at Break",
    kind: "break",
    cause: null,
    run: { kind: "file", path: "again.do", fresh_locals: true },
  });
  await expect(again.getByRole("button", { name: "Run the file again" })).toBeEnabled();

  await again.getByRole("button", { name: "Run the file again" }).click();
  await expect(again).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__dofile.state.lastRun.value?.path)).toBe("again.do");
  expect(await page.evaluate(() => window.__dofile.state.lastRun.value?.rc)).toBe(0);
  await expect(page.getByRole("log", { name: "Log" })).toContainText("42");
});

test("a hint's help link pressed while a run is on or a start is on its way says why in a toast, and runs nothing", async ({
  page,
}) => {
  await showLogWithHelp(page);
  const help = page.getByRole("log", { name: "Log" }).getByRole("button", { name: "help summarize" });
  const toast = toastOf(page);
  const cases: [string, EngineSeed, string][] = [
    [
      "running",
      { s: "running", run: { kind: "file", path: "a.do", fresh_locals: true }, t0: Date.now() },
      "Run is not available until the current run ends",
    ],
    [
      "downloading",
      { s: "downloading", received: 1e6, total: 48e6, t0: Date.now() },
      "The engine is starting. Try again when it is ready.",
    ],
  ];

  for (const [name, st, words] of cases) {
    await showEngine(page, st);
    await clearToast(page);

    await expect(help, name).not.toHaveAttribute("aria-disabled", "true");
    await help.click();
    await expect(toast, name).toHaveText(words);
  }
  expect(await page.evaluate(() => window.__dofile.state.history.value)).toEqual([]);
});

test("an Enter held on a button that moves the focus into the editor types no lines there; one pressed in the editor does", async ({
  page,
}) => {
  const lineCount = () => page.locator(".cm-line").count();

  await page.evaluate(() => window.__dofile.store.write("held.do", new TextEncoder().encode("display 1")));
  if (isPhone(page)) await page.getByRole("tablist", { name: "Views" }).getByRole("tab", { name: "Files" }).click();
  await page
    .getByRole("tree", { name: "Files" })
    .getByRole("treeitem", { name: /^held\.do/ })
    .click();
  await expect(page.locator(".cm-content")).toHaveAttribute("aria-label", "Editor: held.do");
  await showEngine(page, { s: "failed", reason: "unknown", detail: "cause", message: "words" });

  await page.locator(".banner").getByRole("button", { name: "Try again" }).focus();
  await page.keyboard.down("Enter");
  await expect(page.locator(".cm-content")).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await settle(page);
  expect(await lineCount(), "the button's Enter").toBe(1);

  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect.poll(lineCount, "the editor's own Enter").toBe(3);
});

test("a held Enter on a Run button presses it once: the repeats of the key click nothing (the toolbar's Run, the phone's Run, the command line's Start engine and Run command)", async ({
  page,
}) => {
  const clear = () => clearToast(page);
  const toastNow = () => page.evaluate(() => window.__dofile.state.toast.value);

  // Playwright sends a second `down` of a held key as a repeat
  const held = async (button: Locator, words: string, name: string) => {
    await clear();
    await button.focus();
    await page.keyboard.down("Enter");
    await expect.poll(toastNow, name).toBe(words);

    await clear();
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    expect(await toastNow(), `${name}: a repeat clicked the button`).toBeNull();
  };

  const views = page.getByRole("tablist", { name: "Views" });

  await page.evaluate(() => window.__dofile.store.write("held.do", new TextEncoder().encode("display 1\n")));
  if (isPhone(page)) await views.getByRole("tab", { name: "Files" }).click();
  await page
    .getByRole("tree", { name: "Files" })
    .getByRole("treeitem", { name: /^held\.do/ })
    .click();
  await expect(page.locator(".cm-content")).toHaveAttribute("aria-label", "Editor: held.do");

  await showEngine(page, { s: "downloading", received: 1e6, total: 48e6, t0: Date.now() });
  if (isPhone(page)) await views.getByRole("tab", { name: "Editor" }).click();
  await held(
    toolbarOf(page).locator(".btn.primary.run-ctl"),
    "The engine is starting. Try again when it is ready.",
    "the toolbar's Run",
  );

  await showEngine(page, { s: "failed-twice", reason: "memory", detail: "cause", message: "words" });
  if (isPhone(page)) await views.getByRole("tab", { name: "Log" }).click();
  await held(
    page.locator(".cmdline").getByRole("button", { name: "Start engine" }),
    "The engine isn't running",
    "the command line's Start engine",
  );

  await showEngine(page, { s: "running", run: { kind: "file", path: "a.do", fresh_locals: true }, t0: Date.now() });
  await held(
    page.locator(".cmdline").getByRole("button", { name: "Run command" }),
    "Run is not available until the current run ends",
    "the command line's Run command",
  );
});
