// The phone check: what Playwright's iPhone profile cannot see (iOS Safari itself, its on-screen keyboard, a finger's
// tap), checked by numbers in an iPhone simulator. A Mac with Xcode and an iOS simulator runtime; not in CI.
//   npm run phone                          build this tree, then check it
//   npm run phone -- --app <web folder>    check that checkout's build (its dist/app) as it is
// Every wait is for a condition and every tap is checked to have landed on what it was meant for. One line for each
// check; the exit code is 1 when any failed. Each case's screenshot, and the UI test's log, are in .phone/.
import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { resolve } from "node:path";

import type {} from "../e2e/hook.ts";
import { arg } from "../scripts/lib/args.ts";
import { EDITOR_OUT } from "../scripts/urls.ts";
import type { Server } from "./server.ts";
import { BLANK, serve } from "./server.ts";
import type { Phone } from "./simulator.ts";
import { startPhone } from "./simulator.ts";
import { waitFor } from "./wait.ts";

const web = resolve(import.meta.dirname, "..");
const folder = resolve(web, ".phone");
const GAP_PX = 8; // --s2: the toast's distance from what is under it
const WIDTH_PX = 393;

let failures = 0;
function check(what: string, got: unknown, ok: boolean) {
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${what}: ${typeof got === "string" ? got : JSON.stringify(got)}`);
}
const near = (what: string, got: number, want: number) =>
  check(`${what} (${want.toFixed(1)}, within 1 px)`, got.toFixed(1), Math.abs(got - want) <= 1);
const same = (what: string, got: unknown, want: unknown) =>
  check(`${what} (${JSON.stringify(want)})`, got, JSON.stringify(got) === JSON.stringify(want));

/** A pattern for these words and no others. */
const exactly = (text: string) => `^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;

/** The page in the phone: questions to the page, and a finger. */
function driver(phone: Phone, { ask }: Server, origin: { x: number; y: number }) {
  const until = (what: string, fn: () => unknown, timeout?: number) => waitFor(what, () => ask(fn), timeout);

  /** Tap the middle of the one element that matches. Resolves the engine's state at the moment of the tap. */
  const tap = async (selector: string, text?: string | RegExp) => {
    const name = `${selector}${text ? ` ${text}` : ""}`;
    const like = typeof text === "string" ? exactly(text) : text?.source;

    const at = await waitFor(`${name}, at rest and with nothing over it`, () =>
      ask(
        async (selector, like) => {
          const el = window.__phone.find(selector, like);
          if (!el) return null;

          el.scrollIntoView({ block: "nearest", inline: "nearest" });

          const middle = () => {
            const r = el.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          };

          const before = middle();
          await new Promise((resolve) => setTimeout(resolve, 100));
          const { x, y } = middle();
          if (x !== before.x || y !== before.y || !el.contains(document.elementFromPoint(x, y))) return null;

          window.__phone.tap = null;
          return { x: x - visualViewport!.offsetLeft, y: y - visualViewport!.offsetTop };
        },
        selector,
        like,
      ),
    );

    await phone.tap(origin.x + at.x, origin.y + at.y);
    const landed = await waitFor(`the tap on ${name}`, () =>
      ask((selector) => {
        const t = window.__phone.tap;
        const on = t?.target.closest(selector);
        return t && { on: Boolean(on), engine: t.engine, target: t.target.outerHTML.slice(0, 80) };
      }, selector),
    );

    if (!landed.on) throw new Error(`the tap on ${name} landed on ${landed.target}`);
    return landed.engine;
  };

  /** Type into the field that has the focus, which must be the one expected. */
  const type = async (selector: string, text: string) => {
    await waitFor(`the focus in ${selector}`, () =>
      ask((selector) => Boolean(document.activeElement?.closest(selector)), selector),
    );
    await phone.type(text);
  };

  /** Wait until the keyboard is open (or closed), as the page sees it, and the visible area has stopped moving. */
  const keyboard = (open: boolean) =>
    waitFor(`the keyboard ${open ? "open" : "closed"}`, () =>
      ask(
        (open) =>
          "keyboard" in document.documentElement.dataset === open &&
          performance.now() - window.__phone.viewportAt > 600,
        open,
      ),
    );

  const view = (name: string) => tap(".views [role=tab]", name);
  const ready = () => until("the engine ready", () => document.documentElement.dataset.engine === "ready", 300_000);

  /** Close the keyboard (a finger has no key for it) and show a view. */
  const closed = async (name: string) => {
    await ask(() => (document.activeElement as HTMLElement | null)?.blur());
    await keyboard(false);
    await view(name);
  };

  /** Show a toast and measure it at rest, with what is around it. */
  const measure = () =>
    ask(async () => {
      window.__dofile.state.showToast("Saved analysis.do");
      const frame = () => new Promise(requestAnimationFrame);
      await frame();
      await frame();

      const toast = document.querySelector(".toast")!;
      await Promise.all(toast.getAnimations().map((a) => a.finished));

      const box = (selector: string) => {
        const r = document.querySelector(selector)?.getBoundingClientRect();
        return r?.width ? { top: r.top, bottom: r.bottom } : null;
      };

      return {
        toast: box(".toast")!,
        line: box(".cmdline"),
        tabs: box(".views"),
        foot: visualViewport!.offsetTop + visualViewport!.height,
        offset: visualViewport!.offsetTop,
      };
    });

  const strip = async (what: string, wording: RegExp) => {
    const s = await ask(() => {
      const el = document.querySelector<HTMLElement>(".phone-strip")!;
      const parts = [...el.children].filter((c) => c.getBoundingClientRect().width > 0 && !c.matches(".spacer"));
      const boxes = parts.map((c) => c.getBoundingClientRect());

      // not the view's own menu at the strip's end
      const said = parts.filter((c) => !c.matches(".strip-actions"));
      return {
        text: said.map((c) => c.textContent!.trim()).join(" | "),
        overflow: el.scrollWidth - el.clientWidth,
        right: Math.max(...boxes.map((b) => b.right)),
        overlap: boxes.some((b, i) => i > 0 && b.left < boxes[i - 1].right - 0.5),
        wrapped: parts.some((c) => c.getClientRects().length > 1),
      };
    });

    check(`the strip's words, ${what}`, s.text, wording.test(s.text));
    check(
      `the strip fits, ${what}`,
      { right: Math.round(s.right), overflow: s.overflow },
      s.right <= WIDTH_PX && s.overflow <= 0 && !s.overlap && !s.wrapped,
    );
  };

  return { ask, until, tap, type, keyboard, keyboardTop: phone.keyboardTop, view, ready, closed, measure, strip };
}
type Driver = ReturnType<typeof driver>;

const cases: [name: string, run: (d: Driver, origin: { x: number; y: number }) => Promise<void>][] = [
  [
    "the start: the page fits the phone, and the strip says each step",
    async (d) => {
      same("the page's width", await d.ask(() => innerWidth), WIDTH_PX);
      same("cross-origin isolated", await d.ask(() => crossOriginIsolated), true);

      await d.until("the download prompt", () => document.documentElement.dataset.engine === "asking", 60_000);
      await d.strip("with no engine", /^No engine yet$/);

      await d.tap("button", /^Download \d+ MB$/); // the size differs between builds
      await d.ready();

      const said = await d.ask(() => window.__phone.strips);
      const known =
        /^(Loading|No engine yet|Starting · (downloading|.+ \(step \d of \d\) · \d+\.\d s)|Ready)(Engine \d+ MB)?(Graphs loading.*)?$/;
      const odd = said.filter((s) => !known.test(s));
      check(`the ${said.length} wordings of the start, those not known`, odd, odd.length === 0);
      await d.strip("once ready", /^Ready( \| Engine \d+ MB)?( \| Graphs loading.*)?$/);
    },
  ],
  [
    "1. Log view, keyboard closed: the toast is above the command line",
    async (d) => {
      await d.closed("Log");
      const m = await d.measure();
      near("the toast's foot", m.toast.bottom, m.line!.top - GAP_PX);
      check("the command line is above the tab bar", [m.line!.bottom, m.tabs?.top], m.line!.bottom <= m.tabs!.top + 1);
    },
  ],
  [
    "2. Log view, keyboard open: the command line is on the keyboard, the toast above it",
    async (d, origin) => {
      await d.closed("Log");
      await d.tap(".cmdline .field");
      await d.keyboard(true);

      const m = await d.measure();
      same("the tab bar", m.tabs, null);
      near("the command line's foot", m.line!.bottom, m.foot);
      near("the toast's foot", m.toast.bottom, m.line!.top - GAP_PX);

      const top = await d.keyboardTop();
      check(
        "the visible area ends above the keyboard's top on the screen",
        [m.foot - m.offset + origin.y, top],
        top !== null && m.foot - m.offset + origin.y <= top + 1,
      );
      check("the toast is on the screen", m.toast.top - m.offset, m.toast.top >= m.offset);
    },
  ],
  [
    "3. Editor, Files, Data and Results views, keyboard closed: the toast is above the tab bar",
    async (d) => {
      for (const name of ["Editor", "Files", "Data", "Results"]) {
        await d.closed(name);
        const m = await d.measure();
        near(`${name}: the toast's foot`, m.toast.bottom, m.tabs!.top - GAP_PX);
      }
    },
  ],
  [
    "4. Editor view, keyboard open: the toast is above the keyboard",
    async (d, origin) => {
      await d.closed("Editor");
      await d.tap(".cm-content");
      await d.keyboard(true);

      const m = await d.measure();
      same("the tab bar", m.tabs, null);
      near("the toast's foot", m.toast.bottom, m.foot - GAP_PX);

      const top = await d.keyboardTop();
      check(
        "the visible area ends above the keyboard's top on the screen",
        [m.foot - m.offset + origin.y, top],
        top !== null && m.foot - m.offset + origin.y <= top + 1,
      );
    },
  ],
  [
    "5a. The strip after an error; Go to line follows a rename",
    async (d) => {
      await d.ask(async () => {
        const text = "display 1\ndisplay 2\nsummarize nosuch\ndisplay 4\n";
        await window.__dofile.store.write("wrong.do", new TextEncoder().encode(text));
      });

      await d.closed("Files");
      await d.tap('[role=treeitem][title="wrong.do"] .name');
      await d.until("wrong.do open", () => window.__dofile.state.activeTab.value === "wrong.do");
      await d.tap(".topbar .btn.primary:not(.off)"); // Run: its words hold every label it can have
      await d.until("the run's end", () => window.__dofile.state.lastRun.value?.rc === 111, 60_000);
      await d.ready();
      await d.strip("after the error", /^r\(111\) \| line 3 · \d+\.\d\d s \| Engine \d+ MB \| Go to line 3$/);

      await d.closed("Files");
      await d.tap('[role=treeitem][title="wrong.do"] .row-more');
      await d.tap("[role=menuitem]", /^Rename/); // then its shortcut, which the phone hides
      await d.type(".rename-field", "renamed\n"); // over the selected name: the extension stays
      await d.until("renamed.do in the list", () =>
        Boolean(document.querySelector('[role=treeitem][title="renamed.do"]')),
      );

      await d.closed("Log");
      await d.tap(".phone-strip .jump");
      await d.until("the Editor view", () => window.__dofile.state.phoneView.value === "editor");
      await d.until("the caret in the editor", () => Boolean(document.activeElement?.matches(".cm-content")));
      same("the file shown", await d.ask(() => window.__dofile.state.activeTab.value), "renamed.do");

      const caret = () =>
        d.ask(() => getSelection()?.anchorNode?.parentElement?.closest(".cm-line")?.textContent ?? null);
      same("the caret's line", await caret(), "summarize nosuch");
      same(
        "the old name's tabs",
        await d.ask(() => window.__dofile.state.tabs.value.filter((t) => t.path === "wrong.do").length),
        0,
      );
    },
  ],
  [
    "5b. Copy of a matrix is refused when a run lands meanwhile, and works after it",
    async (d) => {
      await d.ask(async () => {
        await window.__dofile.run(
          "clear\nset obs 20\ngenerate x = _n\ngenerate y = x + mod(_n, 3)\nquietly regress y x",
        );
      });
      await d.ready();
      await d.strip("after a run that worked", /^Last run: \d+\.\d\d s \| Engine \d+ MB$/);
      await d.closed("Results");

      // e()'s (the first section); then their number
      await d.tap("tr:not(.sect ~ .sect ~ tr) .fold", /^Matrices/);
      await d.until("the Copy button", () => Boolean(window.__phone.find("button", "^Copy e\\(b\\)$")));

      await d.ask(() => {
        window.__phone.toasts = [];
        window.__dofile.run("sleep 10000\nquietly regress y"); // long enough for the two taps
      });
      await d.until("the run", () => document.documentElement.dataset.engine === "running");
      await d.strip("in a run", /^Running( \| Engine \d+ MB)?$/);

      await d.view("Results"); // a phone's run opens the Log
      same("the engine at the tap on Copy", await d.tap("button", "Copy e(b)"), "running");
      await d.ready();
      await d.until("a toast", () => window.__phone.toasts.length > 0);
      same("the toasts", await d.ask(() => window.__phone.toasts), ["The results changed: copy again"]);

      // the agent notes the toast on show at any change of the page: gone first, or the cleared list gets it again
      await d.until("the toast gone", () => window.__dofile.state.toast.value === null);
      await d.ask(() => {
        window.__phone.toasts = [];
      });

      await d.closed("Results");
      await d.tap("button", "Copy e(b)");
      await d.until("a toast", () => window.__phone.toasts.length > 0);
      same("the toasts of a second Copy", await d.ask(() => window.__phone.toasts), ["Copied e(b)"]);
    },
  ],
];

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });

const undo: (() => void)[] = [];
/** Stop everything the check started, last first, whatever fails. */
function cleanUp() {
  for (const step of undo.splice(0).reverse()) {
    try {
      step();
    } catch (e) {
      console.error(String(e));
    }
  }
}
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    cleanUp();
    process.exit(1);
  });

async function main() {
  if (process.platform !== "darwin") throw new Error("the phone check needs a Mac with Xcode's iOS simulator");

  const given = arg("--app", null);
  const app = given ? resolve(given) : web;
  if (!given)
    execFileSync("sh", ["-c", "SNAPSHOT_QUALITY=5 npm run snapshot && DOFILE_URLS=local npm run build"], {
      cwd: web,
      stdio: "inherit",
    });

  if (!existsSync(resolve(app, EDITOR_OUT, "index.html"))) throw new Error(`no build in ${app}/${EDITOR_OUT}`);

  mkdirSync(folder, { recursive: true });

  // Xcode's cache
  for (const f of readdirSync(folder)) if (f !== "build") rmSync(resolve(folder, f), { recursive: true });

  const port = await freePort();
  const preview: ChildProcess = spawn(
    resolve(app, "node_modules/.bin/vite"),
    ["preview", "--port", String(port), "--strictPort"],
    { cwd: app, stdio: ["ignore", "ignore", "inherit"] },
  );
  undo.push(() => preview.kill());

  await waitFor("the preview server", () => {
    if (preview.exitCode !== null) throw new Error("the preview server ended");
    return fetch(`http://localhost:${port}/`).then(
      (r) => r.ok,
      () => false,
    );
  });

  const server = await serve(port);
  undo.push(server.close);
  const phone = await startPhone(folder);
  undo.push(phone.remove);
  console.log(`iPhone 16, iOS ${phone.ios}, the build in ${app}/${EDITOR_OUT}`);

  // where the page starts on the screen: one tap on an empty page, which says where it was
  const at = { x: 200, y: 400 };
  phone.open(`http://localhost:${server.port}${BLANK}`);
  await phone.activate();
  await waitFor("Safari", () => server.ask(() => document.readyState === "complete").catch(() => false), 60_000);

  const seen = await waitFor("the first tap", async () => {
    await phone.tap(at.x, at.y);
    return server.ask(() => window.__phone.tap && { x: window.__phone.tap.x, y: window.__phone.tap.y });
  });
  const origin = { x: at.x - seen.x, y: at.y - seen.y };

  await server.ask(() => {
    setTimeout(() => location.assign("/?test&sample")); // once this is answered
  });
  await waitFor("the editor", () => server.ask(() => "__dofile" in window).catch(() => false), 60_000);

  const d = driver(phone, server, origin);
  for (const [i, [name, run]] of cases.entries()) {
    console.log(name);
    try {
      await run(d, origin);
    } catch (e) {
      check("the case ran to its end", String(e), false);
      if (i === 0) throw new Error("the page did not start: the other cases need it", { cause: e });
    }

    phone.screenshot(resolve(folder, `case-${i}.png`));
  }

  console.log(failures ? `${failures} checks failed (${folder})` : "every check passed");
}

try {
  await main();
} catch (e) {
  failures++;
  console.error(e);
} finally {
  cleanUp();
}
process.exit(failures ? 1 : 0);
