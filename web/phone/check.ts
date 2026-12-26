// What Playwright's iPhone profile cannot see (iOS Safari itself, its on-screen keyboard, a finger's tap), checked in
// an iPhone simulator.
import type { ChildProcess } from "node:child_process";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { resolve } from "node:path";

import { BREAK_GUARD_MS } from "#app/lib/input/break-guard.ts";

import type {} from "../e2e/hook.ts";
import { arg } from "../scripts/lib/args.ts";
import { EDITOR_OUT, LOCAL_EDITOR_URL, SITE_OUT } from "../scripts/urls.ts";
import type { Server } from "./server.ts";
import { BLANK, serve } from "./server.ts";
import type { Phone } from "./simulator.ts";
import { startPhone } from "./simulator.ts";
import { waitFor } from "./wait.ts";

const web = resolve(import.meta.dirname, "..");
const folder = resolve(web, ".phone");
const GAP_PX = 8;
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

interface Point {
  x: number;
  y: number;
}

const exactly = (text: string) => `^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;

/** A question can go to the page being left and get no answer, so this takes longer than one unanswered question. */
const arrive = <A extends unknown[]>(what: string, { ask }: Server, there: (...args: A) => boolean, ...args: A) =>
  waitFor(what, () => ask(there, ...args).catch(() => false), 60_000);

/** Where the page starts on the screen: a sheet over the page takes one tap and says where it landed. */
async function pageOrigin(phone: Phone, { ask }: Server): Promise<Point> {
  const at = { x: 200, y: 200 };
  await ask(() => {
    const sheet = Object.assign(document.createElement("div"), { id: "phone-sheet" });
    sheet.style.cssText = "position:fixed;inset:0;z-index:2147483647";
    document.body.append(sheet);
    window.__phone.tap = null;
  });

  const seen = await waitFor("the tap on the sheet", async () => {
    await phone.tap(at.x, at.y);
    return ask(() => window.__phone.tap && { x: window.__phone.tap.x, y: window.__phone.tap.y });
  });

  await ask(() => document.getElementById("phone-sheet")!.remove());
  return { x: at.x - seen.x, y: at.y - seen.y };
}

function driver(phone: Phone, server: Server, origin: Point) {
  const { ask } = server;
  const until = (what: string, fn: () => unknown, timeout?: number) => waitFor(what, () => ask(fn), timeout);

  const press = async (name: string, selector: string, text?: string | RegExp) => {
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
  };

  const tap = async (selector: string, text?: string | RegExp) => {
    const name = `${selector}${text ? ` ${text}` : ""}`;
    await press(name, selector, text);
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

  /** A link leaves the page, which then cannot say where the tap landed: the page it leads to must. */
  const follow = async (to: Server, selector: string, text: string, path: string) => {
    await press(`the link ${text}`, selector, text);
    await arrive(
      `${path} after the link ${text}`,
      to,
      (path) => location.pathname === path && document.readyState === "complete",
      path,
    );
  };

  const type = async (selector: string, text: string) => {
    await waitFor(`the focus in ${selector}`, () =>
      ask((selector) => Boolean(document.activeElement?.closest(selector)), selector),
    );
    await phone.type(text);
  };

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

  const closed = async (name: string) => {
    await ask(() => (document.activeElement as HTMLElement | null)?.blur());
    await keyboard(false);
    await view(name);
  };

  const rotate = async (to: "portrait" | "landscape") => {
    const before = await ask(() => performance.now());
    await phone.rotate(to);
    await waitFor(`the page at rest in ${to}`, () =>
      ask(
        (wide, before) => {
          const { viewportAt } = window.__phone;
          return innerWidth > innerHeight === wide && viewportAt > before && performance.now() - viewportAt > 600;
        },
        to === "landscape",
        before,
      ),
    );
    Object.assign(origin, await pageOrigin(phone, server));
  };

  /** Run's button turns into Break's as the run starts, before the tap is asked about. */
  const pressRun = () => tap(".topbar .btn:is(.primary, .stop):not(.off)");

  const runFile = async (path: string, code: string) => {
    await ask(
      async (path, code) => {
        await window.__dofile.store.write(path, new TextEncoder().encode(code));
      },
      path,
      code,
    );
    await closed("Files");
    await tap(`[role=treeitem][title="${path}"] .name`);
    await waitFor(`${path} open`, () => ask((path) => window.__dofile.state.activeTab.value === path, path));
    await pressRun();
  };

  const save = async () => {
    await tap(".file-switcher");
    await tap("[role=menuitem]", "Save");
    await until("the file saved", () => {
      const { tabs, activeTab } = window.__dofile.state;
      return tabs.value.some((t) => t.path === activeTab.value && !t.dirty);
    });
  };

  const runCount = () => ask(() => window.__dofile.state.engineRuns.value);
  /** The count goes up as a run starts, in the same step that leaves "ready". */
  const ranSince = (count: number) =>
    waitFor(
      "the run's end",
      () =>
        ask((n) => {
          const { engine, engineRuns } = window.__dofile.state;
          return engineRuns.value > n && engine.value.s === "ready";
        }, count),
      60_000,
    );

  const editorText = () =>
    ask(() => [...document.querySelectorAll(".cm-line")].map((line) => line.textContent).join("\n"));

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

  return {
    ...{ ask, until, tap, follow, type, keyboard, view, ready, closed, measure, strip },
    ...{ rotate, runFile, pressRun, save, runCount, ranSince, editorText },
    keyboardTop: phone.keyboardTop,
    clipboard: phone.clipboard,
    server,
  };
}
type Driver = ReturnType<typeof driver>;

const cases: [
  name: string,
  run: (d: Driver, origin: Point, site: { server: Server; driver: Driver }) => Promise<void>,
][] = [
  [
    "the start: the page fits the phone, and the strip says each step",
    async (d) => {
      same("the page's width", await d.ask(() => innerWidth), WIDTH_PX);
      same("cross-origin isolated", await d.ask(() => crossOriginIsolated), true);

      await d.until("the download prompt", () => document.documentElement.dataset.engine === "asking", 60_000);
      await d.strip("with no engine", /^No engine yet$/);

      await d.tap("button", /^Download \d+ MB$/);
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
      await d.tap(".topbar .btn.primary:not(.off)");
      await d.until("the run's end", () => window.__dofile.state.lastRun.value?.rc === 111, 60_000);
      await d.ready();
      await d.strip("after the error", /^r\(111\) \| line 3 · \d+\.\d\d s \| Engine \d+ MB \| Go to line 3$/);

      await d.closed("Files");
      await d.tap('[role=treeitem][title="wrong.do"] .row-more');
      await d.tap("[role=menuitem]", /^Rename/);
      await d.type(".rename-field", "renamed\n");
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

      await d.tap("tr:not(.sect ~ .sect ~ tr) .fold", /^Matrices/);
      await d.until("the Copy button", () => Boolean(window.__phone.find("button", "^Copy e\\(b\\)$")));

      await d.ask(() => {
        window.__phone.toasts = [];
        window.__dofile.run("sleep 10000\nquietly regress y"); // long enough for the two taps
      });
      await d.until("the run", () => document.documentElement.dataset.engine === "running");
      await d.strip("in a run", /^Running( \| Engine \d+ MB)?$/);

      await d.view("Results");
      same("the engine at the tap on Copy", await d.tap("button", "Copy e(b)"), "running");
      await d.ready();
      await d.until("a toast", () => window.__phone.toasts.length > 0);
      same("the toasts", await d.ask(() => window.__phone.toasts), ["The results changed: copy again"]);

      // the agent notes the toast on show at any change of the page, so it must be gone first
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
  [
    "6. A graph a run draws shows in the log, and a tap opens it full size",
    async (d) => {
      const before = await d.runCount();
      await d.runFile("graph.do", "clear\nset obs 20\ngenerate x = _n\ngenerate y = x^2\nscatter y x\n");
      await d.ranSince(before);
      same("the run's return code", await d.ask(() => window.__dofile.state.lastRun.value?.rc), 0);

      const drawn = (selector: string) =>
        d.ask((selector) => {
          const image = document.querySelector<HTMLImageElement>(selector);
          if (!image?.complete || !image.naturalWidth) return null;
          const { left, right, top, bottom } = image.getBoundingClientRect();
          return { left, right, top, bottom };
        }, selector);

      await d.closed("Log");
      const inLog = await waitFor("the graph in the log", () => drawn(".inline-graph img"));
      check("the graph fits the log's width", inLog, inLog.left >= 0 && inLog.right <= WIDTH_PX);

      await d.tap(".inline-graph");
      const full = await waitFor("the graph at full size", () => drawn(".viewer .graph-card img"));
      const height = await d.ask(() => innerHeight);
      check(
        "the full-size graph is wide, and on the screen",
        full,
        full.left >= 0 &&
          full.right <= WIDTH_PX &&
          full.top >= 0 &&
          full.bottom <= height &&
          full.right - full.left > 300,
      );

      await d.tap(".viewer .vclose");
      await d.until("the full-size view closed", () => !document.querySelector(".viewer"));
    },
  ],
  [
    "7. Break stops a long run; the engine and the data stay",
    async (d) => {
      const before = await d.runCount();
      const loop = "while 1 {\n    quietly count\n}";
      await d.runFile("long.do", `clear\nset obs 7\ngenerate kept = _n\ndisplay "loop starts"\n${loop}\n`);

      const showsLoop = (answersAfterMs: number) => {
        const engine = window.__dofile.state.engine.value;
        return (
          engine.s === "running" &&
          Date.now() - engine.t0 > answersAfterMs &&
          /^loop starts$/m.test(document.querySelector(".log-body")!.textContent!)
        );
      };
      await waitFor("the loop, and a Break button that answers", () => d.ask(showsLoop, BREAK_GUARD_MS + 100));

      // the same button is Run again once the run has stopped
      same("the engine at the tap on Break", await d.tap(".topbar .btn:is(.stop, .primary)"), "running");
      await d.ready();
      same("the run's return code", await d.ask(() => window.__dofile.state.lastRun.value?.rc), 1);
      same("the view", await d.ask(() => window.__dofile.state.phoneView.value), "log");
      await d.strip("after Break", /^r\(1\) \| before line \d · \d+\.\d+ s \| Engine \d+ MB/);

      const after = await d.ask(async () => {
        const result = await window.__dofile.run('quietly summarize kept\ndisplay r(N) " " r(sum)');
        return { rc: result?.rc, kept: /^7 28$/m.test(result?.log ?? "") };
      });
      same("the data after Break", after, { rc: 0, kept: true });
      same("the runs of this engine, which a reset sets to 0", (await d.runCount()) - before, 2);
    },
  ],
  [
    "8. Turned to landscape and back: nothing is lost, and portrait works as before",
    async (d) => {
      const first = await d.runCount();
      await d.runFile("turn.do", "display 6 * 7\n");
      await d.ranSince(first);
      await d.closed("Editor");
      await d.tap(".cm-content");
      await d.keyboard(true);
      await d.type(".cm-content", "* not saved yet\n");
      await d.ask(() => (document.activeElement as HTMLElement).blur());
      await d.keyboard(false);

      const held = () =>
        d.ask(() => {
          const { tabs, activeTab, phoneView } = window.__dofile.state;
          const active = tabs.value.find((t) => t.path === activeTab.value)!;
          return { file: active.path, unsaved: active.dirty, tabs: tabs.value.length, view: phoneView.value };
        });
      const timesRun = () =>
        d.ask(() => document.querySelector(".log-body")!.textContent!.match(/^42$/gm)?.length ?? 0);
      const outputs = await timesRun();
      const before = { ...(await held()), text: await d.editorText() };
      check("the unsaved line is in the editor", before.text, before.text.includes("* not saved yet"));

      try {
        await d.rotate("landscape");
      } finally {
        await d.rotate("portrait");
      }

      same("the page's width", await d.ask(() => innerWidth), WIDTH_PX);
      const page = await d.ask(() => {
        const app = document.querySelector(".app")!.getBoundingClientRect();
        const bar = document.querySelector(".toolbar")!;
        return {
          overflow: document.documentElement.scrollWidth - innerWidth,
          app: [app.left, app.top, app.right - innerWidth, app.bottom - innerHeight].map(Math.round),
          toolbarOverflow: bar.scrollWidth - bar.clientWidth,
        };
      });
      same("the page fits", page, { overflow: 0, app: [0, 0, 0, 0], toolbarOverflow: 0 });
      same("the editor", { ...(await held()), text: await d.editorText() }, before);
      same("the outputs in the log", await timesRun(), outputs);

      const runs = await d.runCount();
      await d.pressRun();
      await d.ranSince(runs);
      same("the outputs after one more run", await timesRun(), outputs + 1);

      for (const name of ["Files", "Data", "Results", "Log"]) {
        await d.view(name);
        await waitFor(`the ${name} view`, () =>
          d.ask((view) => window.__dofile.state.phoneView.value === view, name.toLowerCase()),
        );
      }
      await d.closed("Editor");
      await d.save();
    },
  ],
  [
    "9. A file made and written in the page is there after a reload",
    async (d) => {
      await d.closed("Files");
      await d.tap(".strip-new");
      await d.type(".rename-field", "mine\n");
      await d.until("mine.do open", () => window.__dofile.state.activeTab.value === "mine.do");
      await d.closed("Editor");
      await d.tap(".cm-content");
      await d.keyboard(true);
      await d.type(".cm-content", "display 1234");
      await d.closed("Editor");
      await d.save();

      await d.ask(() => {
        document.documentElement.dataset.old = ""; // the new page has none
        setTimeout(() => location.reload()); // once this is answered
      });
      await arrive(
        "the editor after the reload",
        d.server,
        () => !("old" in document.documentElement.dataset) && "__dofile" in window,
      );
      await d.ready();

      await d.closed("Files");
      await d.tap('[role=treeitem][title="mine.do"] .name');
      await d.until("mine.do open", () => window.__dofile.state.activeTab.value === "mine.do");
      same("the file's text", await d.editorText(), "display 1234");

      const runs = await d.runCount();
      await d.pressRun();
      await d.ranSince(runs);
      const output = await d.ask(() => document.querySelector(".log-body")!.textContent!);
      check("the engine reads the file", output.slice(-100), /^1234$/m.test(output));
    },
  ],
  [
    "10. The landing and commands pages: width, theme, Copy, and the way to the editor",
    async (d, _, { server, driver: page }) => {
      const fits = async (what: string) => {
        const { innerWidth: width, scrollWidth } = await page.ask(() => ({
          innerWidth,
          scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
        }));
        same(`${what} is as wide as the phone`, [width, scrollWidth], [WIDTH_PX, WIDTH_PX]);
      };
      const theme = () => page.ask(() => document.documentElement.dataset.theme ?? "system");

      await d.ask((url) => {
        setTimeout(() => location.assign(url)); // once this is answered
      }, server.url);
      await arrive("the landing page", server, () => document.readyState === "complete");
      await fits("the landing page");

      const paper = () => page.ask(() => getComputedStyle(document.body).backgroundColor);
      await page.tap("#theme");
      same("the theme after one tap", await theme(), "light");
      const light = await paper();
      await page.tap("#theme");
      same("the theme after two", await theme(), "dark");
      const dark = await paper();
      check("the page's colour, light then dark", [light, dark], light !== dark);

      await page.tap("button", "Copy pip install dofile");
      await page.until("the button to say Copied", () => {
        const done = document.querySelector('[data-copy="pip install dofile"] .copy-done')!;
        return getComputedStyle(done).visibility === "visible" && done.getClientRects().length > 0;
      });
      same("the phone's clipboard", d.clipboard(), "pip install dofile");

      await page.follow(server, "nav a", "Commands", "/commands/");
      await fits("the commands page");
      same("the theme on the commands page", await theme(), "dark");
      check(
        "the commands listed",
        ...(await page.ask((): [number, boolean] => {
          const shown = document.querySelectorAll("#names li").length;
          return [shown, shown > 100];
        })),
      );

      await page.follow(server, "a.wordmark", "dofile", "/");
      await page.follow(d.server, "a", "Open the editor →", "/");
      await d.until("the editor", () => Boolean(document.querySelector('.app[data-layout="phone"] .cm-content')));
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

async function startPreview(app: string, ...options: string[]) {
  const port = await freePort();
  const preview: ChildProcess = spawn(
    resolve(app, "node_modules/.bin/vite"),
    ["preview", ...options, "--port", String(port), "--strictPort"],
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
  return port;
}

const undo: (() => void)[] = [];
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
  if (!given) {
    execFileSync("sh", ["-c", "SNAPSHOT_QUALITY=5 npm run snapshot && DOFILE_URLS=local npm run build"], {
      cwd: web,
      stdio: "inherit",
    });
  }

  for (const out of [EDITOR_OUT, SITE_OUT])
    if (!existsSync(resolve(app, out, "index.html"))) throw new Error(`no build in ${app}/${out}`);

  // the check's server replaces this link: any other would take the phone out of the check, even to production
  for (const page of ["index.html", "commands/index.html"])
    if (!readFileSync(resolve(app, SITE_OUT, page), "utf8").includes(`href="${LOCAL_EDITOR_URL}"`)) {
      throw new Error(
        `${SITE_OUT}/${page} does not link to ${LOCAL_EDITOR_URL}: build with DOFILE_URLS=local and this E2E_PORT`,
      );
    }

  mkdirSync(folder, { recursive: true });

  for (const f of readdirSync(folder)) if (f !== "build") rmSync(resolve(folder, f), { recursive: true });

  const server = await serve(await startPreview(app));
  undo.push(server.close);

  // the build's link to the editor names a port nobody listens on here
  const toEditor = (html: string) => html.replaceAll(LOCAL_EDITOR_URL, server.url);
  const site = await serve(await startPreview(app, "--mode", "site"), toEditor);
  undo.push(site.close);
  const phone = await startPhone(folder);
  undo.push(phone.remove);
  console.log(`iPhone 16, iOS ${phone.ios}, the build in ${app}/${EDITOR_OUT}`);

  phone.open(new URL(BLANK, server.url).href);
  await phone.activate();
  await arrive("Safari", server, () => document.readyState === "complete");
  const origin = await pageOrigin(phone, server);

  await server.ask(() => {
    setTimeout(() => location.assign("/?test&sample")); // once this is answered
  });
  await arrive("the editor", server, () => "__dofile" in window);

  const d = driver(phone, server, origin);
  const pages = { server: site, driver: driver(phone, site, origin) };
  for (const [i, [name, run]] of cases.entries()) {
    console.log(name);
    try {
      await run(d, origin, pages);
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
