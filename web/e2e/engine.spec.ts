// The engine in real browsers, through the page's test hook (app/dev/test-hook.ts). Files go in with store.write, code runs through
// the run controller (window.__dofile.run), Break and Reset through the engine controller (breakRun, reset).

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { engineState, expect, keepFiles, ready, retryFirstGoto, SAMPLE, startEngine, test } from "./fixtures.ts"; // storage kept by default (fixtures.ts)
import { seedLog } from "./seed.ts";

const data = new URL("../../tests/conformance/data/", import.meta.url);
const ref = JSON.parse(readFileSync(new URL("ref.json", data), "utf8"));

async function upload(page: Page, name: string) {
  const b64 = readFileSync(new URL(name, data)).toString("base64");
  await page.evaluate(
    ([name, b64]) =>
      window.__dofile.store.write(
        name,
        Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)),
      ),
    [name, b64] as const,
  );
}
async function run(page: Page, code: string, rc = 0) {
  const r = await page.evaluate((code) => window.__dofile.run(code), code);
  expect(r, "the engine was ready").not.toBeNull();
  expect(r!.rc, r!.log.slice(-2000)).toBe(rc);
  return r!;
}

test("runs .do code on stored files, breaks at a safe point with the data kept, and keeps the files across a reload and a reset", async ({
  page,
}) => {
  page.on("pageerror", (e) => console.log(`page error: ${e.message}`));
  await page.goto("?test");
  await startEngine(page);
  await ready(page);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await upload(page, "cps.dta");

  let r = await run(
    page,
    String.raw`use C:\Users\me\proj\cps, clear
generate double lwage = ln(wage_hr)
generate double exper = age - yrsed - 6
generate double exper2 = exper^2
regress lwage yrsed exper exper2
display "B=" %20.12g _b[yrsed]
scatter lwage yrsed`,
  );
  expect(r.log).toContain(String.raw`(path C:\Users\me\proj\cps.dta is cps.dta in the working folder)`);
  const b = Number(r.log.match(/^B=\s*(\S+)/m)![1]);
  expect(Math.abs(b - ref.ols_b_yrsed)).toBeLessThan(1e-6 * Math.abs(ref.ols_b_yrsed));
  expect(r.images).toHaveLength(1);

  // Break, as the toolbar's Break does it (the engine controller): `breaking`, then the interrupt buffer stops the loop at
  // a safe point, rc 1; the data stays, and no reset happened
  const loop = page.evaluate(() => window.__dofile.run("while 1 {\n quietly replace exper = exper + 1\n}"));
  await expect.poll(() => page.evaluate(() => window.__dofile.state.engine.value.s)).toBe("running");
  await page.waitForTimeout(1500);
  expect(
    await page.evaluate(() => {
      window.__dofile.breakRun();
      return window.__dofile.state.engine.value.s;
    }),
  ).toBe("breaking");
  expect((await loop)?.rc).toBe(1);
  expect(await page.evaluate(() => window.__dofile.state.engine.value.s)).toBe("ready");
  expect(await page.evaluate(() => window.__dofile.state.banners.value)).toEqual([]); // no reset; no storage banner (fixtures.ts)
  expect((await run(page, 'display "N=" _N')).log).toContain("N=15528");

  // a reload: the files come back from the store
  await page.reload();
  await startEngine(page); // WebKit's in-memory context drops the Cache on a reload: the page asks again there
  await ready(page);
  expect((await page.evaluate(() => window.__dofile.store.list())).map((f) => f.path)).toContain("cps.dta");

  // Reset, as the dialog's Reset does it (the engine controller): a new engine, the reset banner; data gone, files kept
  await page.evaluate(() => window.__dofile.reset());
  await ready(page);
  expect(await page.evaluate(() => window.__dofile.state.banners.value)).toEqual([
    { b: "reset", reason: "reset by you", kind: "user", cause: null, run: null },
  ]);
  r = await run(page, 'display "N=" _N\nuse cps, clear\ndisplay "M=" _N');
  expect(r.log).toContain("N=0");
  expect(r.log).toContain("M=15528");
});

// The two package gaps in every browser: xlwt/xlrd (legacy .xls) and pyreadstat (built for Pyodide, web/wheels/), which
// reads SAS transport and SPSS files without pandas. `export sasxport` needs pandas, which the page leaves out: it must
// say so with rc 199 (ODT-32), not crash.
test("legacy .xls and the ReadStat formats work: xlwt, xlrd and pyreadstat are installed", async ({ page }) => {
  page.on("pageerror", (e) => console.log(`page error: ${e.message}`));
  await page.goto("?test");
  await startEngine(page);
  await ready(page);
  await upload(page, "small.xpt");
  await upload(page, "small.sav");
  const r = await run(
    page,
    `clear
set obs 4
generate x = _n * 1.5
export excel using t.xls, firstrow(variables) replace
clear
import excel using t.xls, firstrow clear
display "XLS=" _N " " x[4]
clear
import sasxport small
display "XPT=" _N " " x[4] " " s[2]
import spss using small.sav, clear
display "SAV=" _N " " x[4] " " s[2]`,
  );
  expect(r.log).toContain("XLS=4 6");
  expect(r.log).toContain("XPT=4 6 a2");
  expect(r.log).toContain("SAV=4 6 a2");
  expect((await run(page, "export sasxport out, replace", 199)).log).toContain("it needs the pandas package");
});

// The default start, from the memory snapshot: download() fills the Cache before each start, so the start reads it from
// there, a reload too, with no download prompt; with the Cache deleted, a reload asks again.
test("the default start: from the memory snapshot, runs native code and a graph, and caches it; the prompt only when nothing is cached", async ({
  playwright,
  browserName,
}, testInfo) => {
  // A persistent profile on disk, as a real browser has. Playwright's default context keeps storage in memory, and WebKit
  // drops the whole Cache API when such a page is reloaded, so "read from cache" after a reload could never hold there.
  const dir = mkdtempSync(join(tmpdir(), "dofile-e2e-"));
  const u = testInfo.project.use;
  const context = await playwright[browserName].launchPersistentContext(dir, {
    baseURL: u.baseURL,
    userAgent: u.userAgent,
    viewport: u.viewport,
    deviceScaleFactor: u.deviceScaleFactor,
    isMobile: u.isMobile,
    hasTouch: u.hasTouch,
  });
  try {
    await keepFiles(context); // the fixture covers only the test's own context
    const page = await context.newPage();
    retryFirstGoto(page);
    const notes: string[] = [];
    page.on("console", (m) => {
      if (m.text().includes("[dofile] snapshot start")) notes.push(m.text());
    });
    page.on("pageerror", (e) => console.log(`page error: ${e.message}`));
    await page.goto("?test");
    await startEngine(page);
    await ready(page);
    const r = await run(page, SAMPLE);
    expect(r.images).toHaveLength(1);
    // the run's breakdown (a snapshot built from an older wheel has none: rebuild it)
    expect(Object.keys(r.timing ?? {}).sort()).toEqual(["encode", "engine", "parse", "save"]);
    expect(await page.evaluate(() => window.__dofile.engine.startup)).toMatchObject({
      mode: "snapshot",
      fetched: "read from cache",
    });
    expect(notes.at(-1)).toContain("read from cache"); // download() filled the Cache just before

    // a reload: the start files are all in the Cache, so the page starts without the download prompt
    await page.reload();
    await expect.poll(() => engineState(page)).not.toMatch(/^(none)?$/);
    expect(await engineState(page), "no prompt: the Cache holds the start files").not.toBe("asking");
    await ready(page);
    await expect.poll(() => notes.length).toBe(2);
    expect(notes.at(-1)).toContain("read from cache");
    expect(notes.at(-1)).toContain("decompress");
    expect(notes.join("\n")).not.toContain("NOT CACHED"); // the browser took the files; a refusal would be said here

    // what the browser keeps is the compressed files (about 46 MB), not the 229 MB they decompress to
    const stored = await page.evaluate(async () => {
      let bytes = 0;
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const req of await cache.keys()) bytes += (await (await cache.match(req))!.blob()).size;
      }
      return bytes;
    });
    expect(stored).toBeGreaterThan(10e6);
    expect(stored).toBeLessThan(80e6);

    // the start files deleted (evicted, cleared): the next load asks again before it downloads
    await page.evaluate(async () => {
      for (const name of await caches.keys()) if (name.startsWith("dofile-snapshot-")) await caches.delete(name);
    });
    await page.reload();
    await expect(page.getByRole("dialog", { name: "Download the engine?" })).toBeVisible({ timeout: 30_000 });
    expect(await engineState(page)).toBe("asking");
  } finally {
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// The cap on the engine's heap (engine/memcap.ts, snapshot.ts HEAP_MAX_PATCH): the page passes ?memcap=<MB> to the worker, a
// big allocation fails inside Python as MemoryError, which the engine reports as r(909), and the data and the engine
// stay. The iPhone project is capped by its user agent (750 MB) in every other test too. 400 MB is above the restored
// heap (130 MB) and under what 10 million doubles and the copies `generate` makes need (about 1 GB uncapped).
const CAP_MIB = 400;
async function overTheCap(page: Page, query: string) {
  const logged: string[] = [];
  page.on("console", (m) => logged.push(m.text()));
  page.on("pageerror", (e) => console.log(`page error: ${e.message}`));
  await page.goto(query);
  await startEngine(page);
  await ready(page);
  expect(logged).toContain(`[dofile] engine memory cap: ${CAP_MIB} MB, ?memcap=${CAP_MIB}`);
  await run(page, "clear\nset obs 10000000");
  const r = await run(page, "generate double x1 = runiform()", 909);
  expect(r.error).toBe("op. sys. refuses to provide memory");
  expect(r.log).toContain("r(909);");
  const { heap_bytes } = await page.evaluate(() => window.__dofile.engine.query("memory"));
  expect(heap_bytes).toBeLessThanOrEqual(CAP_MIB * 1024 * 1024);
  // an ordinary error: the engine is alive and ready (no reset), the data is kept, and a small command runs
  expect(await engineState(page)).toBe("ready");
  const after = await run(page, "describe, short\ndisplay 1+1");
  expect(after.nobs).toBe(10_000_000);
  expect(after.log).toMatch(/^2$/m);
  // and it does real work again (a new small dataset: another 10-million-row generate would not fit under this cap either)
  const small = await run(page, "clear\nset obs 1000\ngenerate x = _n\nsummarize x");
  expect(small.nobs).toBe(1000);
}

test("?memcap=400: a big allocation fails as r(909) with the data kept and the engine alive", async ({ page }) => {
  test.setTimeout(120_000);
  await overTheCap(page, `?test&memcap=${CAP_MIB}`);
});

// The same cap on the normal boot (Pyodide's own loader from the CDN, patched in the worker). Chromium only: the normal boot
// loads about 60 MB from the CDN, and in WebKit it stalls now and then (see shell.spec.ts); the cap's code is the same there.
test("?snapshot=0&memcap=400: the normal boot is capped too", async ({ page, browserName }) => {
  test.skip(
    browserName !== "chromium",
    "the normal boot is slow and CDN-bound; the cap's code does not differ by browser",
  );
  test.setTimeout(300_000);
  await overTheCap(page, `?snapshot=0&test&memcap=${CAP_MIB}`);
});

// Browsers refuse a buffer with a RangeError. Refused here in the worker's script: the unpacked heap and site-packages are
// over 50 MB each, and nothing else the start allocates by length is.
test("too little memory to unpack the start files: the start fails with reason memory and the files stay in the Cache", async ({
  page,
}) => {
  await page.route("**/assets/worker-*.js", async (route) => {
    const response = await route.fetch();
    const refuse = `{
      const Real = Uint8Array;
      self.Uint8Array = new Proxy(Real, {
        construct(target, args, asked) {
          if (typeof args[0] === "number" && args[0] > 50e6) throw new RangeError("Array buffer allocation failed");
          return Reflect.construct(target, args, asked === self.Uint8Array ? target : asked);
        },
      });
    }`;
    await route.fulfill({ response, body: `${refuse}\n${await response.text()}` });
  });
  await page.goto("?test");
  await startEngine(page);
  await expect.poll(() => engineState(page), { timeout: 120_000 }).toBe("failed");

  const failure = await page.evaluate(() => {
    const st = window.__dofile.state.engine.value;
    return "reason" in st ? st.reason : undefined;
  });
  expect(failure).toBe("memory");
  expect(await page.evaluate(() => window.__dofile.engine.cached()), "the files are not damaged").toBe(true);
});

/** The numbers n of the log's lines "line n", in the order they are shown. */
const lineNumbers = (text: string) => [...text.matchAll(/^line (\d+)$/gm)].map((m) => Number(m[1]));

test("a streamed run: the log shows its lines in order while the run goes, and the whole log when it ends", async ({
  page,
}) => {
  await page.goto("?test");
  await startEngine(page);
  await ready(page);
  const log = page.getByRole("log", { name: "Log" });
  // every text the running run's log item takes, as the signal is set
  await page.evaluate(() => {
    const w = window as unknown as { seen: string[] };
    w.seen = [];
    window.__dofile.state.log.subscribe((items) => {
      for (const i of items) if (i.t === "text" && i.streaming) w.seen.push(i.text);
    });
  });
  // a line, then 200 ms of work, six times: the engine sends the log before each command
  const code = 'forvalues i = 1/6 {\n display "line `i\'"\n sleep 200\n}';
  const done = page.evaluate((code) => window.__dofile.run(code), code);
  await expect
    .poll(async () => lineNumbers((await log.textContent()) ?? "").length, { timeout: 30_000, intervals: [50] })
    .toBeGreaterThan(1);
  expect(await engineState(page), "a line shows while the run goes on").toBe("running");
  const midway = lineNumbers((await log.textContent()) ?? "");
  expect(midway, "the lines so far, in order, from the first").toEqual(midway.map((_, i) => i + 1));
  expect(midway.length).toBeLessThan(6);
  const r = await done;
  expect(r!.rc, r!.log).toBe(0);
  await expect.poll(async () => lineNumbers((await log.textContent()) ?? "")).toEqual([1, 2, 3, 4, 5, 6]);
  // each text the signal took was the one before it, longer: the page grew the item, and the lines came in several steps
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  for (let i = 1; i < seen.length; i++)
    expect(seen[i].startsWith(seen[i - 1]), `step ${i} extends step ${i - 1}`).toBe(true);
  expect(
    new Set(seen.map((s) => lineNumbers(s).length)).size,
    "at least four steps of different length",
  ).toBeGreaterThanOrEqual(4);
});

// Cost of the log per streamed chunk (opt in: DOFILE_STREAM_BENCH=1; each size is a run of its own, a line and 10 ms of work per pass: lines printed in one burst
// reach the page as few chunks). The log item is
// replaced by each chunk, so the log's per-item caches miss and the whole text is split again: the time from a chunk to
// the log's DOM change should grow with the text. It measures and asserts only that the run completes.
test("a long streamed run: the log's cost per chunk (a measurement, DOFILE_STREAM_BENCH=1)", async ({ page }, info) => {
  test.skip(!process.env.DOFILE_STREAM_BENCH, "a measurement: set DOFILE_STREAM_BENCH=1");
  await page.goto("?test");
  await startEngine(page);
  await ready(page);
  for (const n of [50, 500]) {
    await seedLog(page, []);
    await page.evaluate(() => {
      const w = window as unknown as { bench: { sets: number; commits: number; renderMs: number; lastSet: number } };
      const b = { sets: 0, commits: 0, renderMs: 0, lastSet: 0 };
      w.bench = b;
      window.__dofile.state.log.subscribe(() => {
        b.sets++;
        b.lastSet = performance.now();
      });
      new MutationObserver(() => {
        b.commits++;
        b.renderMs += performance.now() - b.lastSet;
      }).observe(document.querySelector("pre.log")!, { subtree: true, childList: true, characterData: true });
    });
    const t0 = Date.now();
    const r = await page.evaluate(
      (n) => window.__dofile.run(`forvalues i = 1/${n} {\n display "line \`i' ${"x".repeat(150)}"\n sleep 10\n}`),
      n,
    );
    const ms = Date.now() - t0;
    expect(r!.rc, r!.log.slice(-500)).toBe(0);
    const b = await page.evaluate(() => (window as unknown as { bench: Record<string, number> }).bench);
    const line = `${info.project.name}, ${n} chunks: ${b.sets} log sets, ${b.commits} DOM commits, ${(b.renderMs / Math.max(b.commits, 1)).toFixed(2)} ms from a set to its DOM change (mean), ${ms} ms the run`;
    console.log(line);
    info.annotations.push({ type: "stream-cost", description: line });
  }
});
