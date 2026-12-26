// Time until the engine is ready, for a first visit and a return visit (a reload in the same browser context), by
// network speed. Needs `npm run snapshot`, then `npm run build:local`. Writes docs/img/startup-times.json, which
// docs/img/make-startup-times.mjs draws.
//
//   node tools/measure-startup.ts [--reps 3] [--nets unthrottled,100,30] [--modes normal,snapshot] [--out FILE]
//                                    [--first-run display,graph] [--during-import display,graph] [--import-delay-ms 100]
//                                    [--first-run-delay-ms 0] [--engine chromium|webkit|firefox]
//
// --engine: WebKit and Firefox run unthrottled only, since the throttle is Chromium's DevTools protocol.
// --first-run: a run submitted the moment the engine is ready (or --first-run-delay-ms later), timed from the page's
// start; `sinceSubmit` has the same times from the submit.
// --during-import: a run on the return visit, --import-delay-ms after the worker's "written" line, while the background
// import runs. If `warmedBeforeSubmit` is true, the import was already over and the row is no measure of it.
//
// The pages come from a small server that does what a real host does (brotli, caching, isolation headers); `vite
// preview` does not, and gives other numbers. Pyodide's runtime comes from the real CDN, so the unthrottled rows depend
// on this machine's connection.

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";

import type { BrowserContext, BrowserType, Page } from "@playwright/test";
import { chromium, firefox, webkit } from "@playwright/test";

import { arg } from "../scripts/lib/args.ts";
import { EDITOR_OUT } from "../scripts/urls.ts";

const WAIT_LIMIT_MS = 300_000; // for the engine, a first run, or a "graphics part" line
const WARMED_NOTES_LIMIT_MS = 30_000;
const BYTES_PER_S_PER_MBPS = 125_000;

const here = fileURLToPath(new URL(".", import.meta.url));
const dist = join(here, "..", EDITOR_OUT);
const out = arg("--out", join(here, "../../docs/img/startup-times.json"));
const reps = Number(arg("--reps", 3));
const modes = arg("--modes", "normal,snapshot").split(",");
type Net = { label: string; latency: number; mbps: number };
const NETS: Record<string, Net> = {
  unthrottled: { label: "Unthrottled", latency: 0, mbps: 0 },
  100: { label: "100 Mbps, 20 ms", latency: 20, mbps: 100 },
  30: { label: "30 Mbps, 50 ms", latency: 50, mbps: 30 },
};
const engine = arg("--engine", "chromium");
const ENGINES: Record<string, BrowserType> = { chromium, webkit, firefox };
const BROWSER_NAMES: Record<string, string> = { webkit: "WebKit", firefox: "Firefox" };
if (!ENGINES[engine]) throw new Error(`--engine ${engine}: chromium, webkit or firefox`);
const importDelayMs = Number(arg("--import-delay-ms", 100));
const firstRunDelayMs = Number(arg("--first-run-delay-ms", 0));
const nets = arg("--nets", "unthrottled,100,30")
  .split(",")
  .map((k) => ({ key: k, ...NETS[k] }));
if (engine !== "chromium" && nets.some((n) => n.mbps))
  throw new Error(`--engine ${engine}: --nets unthrottled only (the throttle is Chromium's)`);
if (!existsSync(join(dist, "index.html")))
  throw new Error(`no web/${EDITOR_OUT}: run \`npm run build:local\` (after \`npm run snapshot\`)`);

const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".whl": "application/octet-stream",
  ".bin": "application/octet-stream",
  ".svg": "image/svg+xml",
  ".css": "text/css",
};
// a host does not recompress .bin or .whl
const COMPRESS = new Set([".html", ".js", ".mjs", ".json", ".wasm", ".svg", ".css"]);
const memo = new Map<string, { raw: Buffer; br: Buffer | null }>();
const body = (path: string) => {
  if (!memo.has(path)) {
    const raw = readFileSync(path);
    memo.set(path, {
      raw,
      br: COMPRESS.has(extname(path))
        ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } })
        : null,
    });
  }
  return memo.get(path)!;
};
const served = { bytes: 0 };
const server = createServer((req, res) => {
  const url = new URL(req.url!, "http://x");
  let path = normalize(join(dist, decodeURIComponent(url.pathname)));
  if (!path.startsWith(dist)) {
    res.writeHead(403).end();
    return;
  }

  if (existsSync(path) && statSync(path).isDirectory()) path = join(path, "index.html");
  if (!existsSync(path)) {
    res.writeHead(404).end();
    return;
  }

  const ext = extname(path);
  const { raw, br } = body(path);
  const useBr = br && /\bbr\b/.test(req.headers["accept-encoding"] ?? "");
  const payload = useBr ? br : raw;
  const hashed = url.pathname.includes("/assets/");

  res.writeHead(200, {
    "Content-Type": TYPES[ext] ?? "application/octet-stream",
    "Content-Length": payload.length,
    ...(useBr ? { "Content-Encoding": "br" } : {}),
    Vary: "Accept-Encoding",
    "Cache-Control": hashed
      ? "public, max-age=31536000, immutable"
      : url.pathname.endsWith("start-files.json")
        ? "no-cache"
        : "public, max-age=3600",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  });

  served.bytes += payload.length;
  res.end(payload);
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
// listening on a port: an address object, not a pipe name
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const browser = await ENGINES[engine].launch();
const profiles: string[] = [];
type Timed = { t0: number; resultAt: number; rc?: number; images: number; newGraphs: number; imageAt?: number };
declare global {
  interface Window {
    __engineAt?: { s: string; at: number };
    __runStarted?: boolean;
    __runAndTime: (code: string) => Promise<Timed>;
    __firstRun?: Timed;
  }
}
const watchEngine = () => {
  new MutationObserver(() => {
    const s = document.documentElement.dataset.engine;
    if (s === "asking") window.__dofile.start();
    if ((s === "ready" || s === "failed" || s === "failed-twice") && !window.__engineAt)
      window.__engineAt = { s, at: performance.now() };
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-engine"] }); // <html> may not exist yet
};
const secondsToReady = async (page: Page) => {
  await page.waitForFunction(() => window.__engineAt, null, { timeout: WAIT_LIMIT_MS });
  const { s, at } = (await page.evaluate(() => window.__engineAt))!;
  if (s !== "ready") {
    const why = await page.evaluate(() => {
      const state = window.__dofile?.state.engine.value;
      return state && "message" in state ? (state.message ?? "") : "";
    });
    throw new Error(`the engine did not start (${s}): ${why}`);
  }
  return Number((at / 1000).toFixed(2));
};

// The cold visit waits for the graphics part to land before the reload, which would kill its fetch.
type StartList = { built: string; snapshot?: Record<string, { size: number }> };
const startList: StartList = JSON.parse(readFileSync(join(dist, "start-files.json"), "utf8"));
const lazy = Boolean(startList.snapshot?.graphics);
const GRAPH = "clear\nset obs 10\ngen x = _n\nscatter x x";
const CODES: Record<string, string> = { display: "display 1", graph: GRAPH };
const runAndTime = (code: string) =>
  new Promise<Timed>((resolve) => {
    const imageLimitMs = 30_000; // declared here: the function is sent to the page as text

    const shown = () =>
      [...document.querySelectorAll("img")].filter(
        (i) => /^(data:image\/png|blob:)/.test(i.src) && i.complete && i.naturalWidth > 0,
      ).length;

    const before = shown();
    const t0 = performance.now();

    window.__dofile.run(code).then((r) => {
      const resultAt = performance.now();
      const n = r?.images?.length ?? 0;
      const out = { t0, resultAt, rc: r?.rc, images: n, newGraphs: r?.new_graphs ?? 0 };
      if (!n) return resolve(out);

      const poll = () => {
        if (shown() > before) resolve({ ...out, imageAt: performance.now() });
        else if (performance.now() - resultAt > imageLimitMs) resolve(out);
        else requestAnimationFrame(poll);
      };
      poll();
    });
  });
const runAtReady = ({ code, delayMs }: { code: string; delayMs: number }) => {
  new MutationObserver((_, obs) => {
    if (document.documentElement.dataset.engine !== "ready" || window.__runStarted) return;
    window.__runStarted = true;
    obs.disconnect();
    const submit = () =>
      window.__runAndTime(code).then((r) => {
        window.__firstRun = r;
      });
    if (delayMs) setTimeout(submit, delayMs);
    else submit(); // in the observer itself: no timer in between
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-engine"] });
};
const sec = (ms: number) => Number((ms / 1000).toFixed(2));

type PartRequest = {
  bytes: number | null;
  requestToEndMs: number | null;
  firstByteMs: number | null;
  fromServiceWorkerOrCache: boolean | null;
};
type DuringVisit = {
  ready: number;
  writtenAtMs: number;
  importDelayMs: number;
  warmedBeforeSubmit: boolean;
  result: number;
  image: number | null;
  rc?: number;
  images: number;
  coldPartNotes: string[];
  warmPartNotes: string[];
  partRequests: PartRequest[];
};
type FirstRunTimes = {
  ready: number;
  result: number;
  image: number | null;
  submittedAt: number;
  sinceSubmit: { result: number; image: number | null };
  rc?: number;
  images: number;
};
type FirstRunVisit = FirstRunTimes & {
  partNote?: string;
  coldPartNotes: string[];
  partRequests: PartRequest[];
  warm: FirstRunTimes;
  warmPartNotes: string[];
};
type PlainVisit = {
  cold: number;
  warm: number;
  coldBytesFromHost: number;
  coldNote?: string;
  warmNote?: string;
  coldPartNotes: string[];
  warmPartNotes: string[];
  partRequests: PartRequest[];
  warmGraph: { rc?: number; images: number; result: number; image: number | null };
};
function visit(mode: string, net: Net, job: { during: string }): Promise<DuringVisit>;
function visit(mode: string, net: Net, job: { firstRun: string }): Promise<FirstRunVisit>;
function visit(mode: string, net: Net): Promise<PlainVisit>;
async function visit(
  mode: string,
  net: Net,
  job: { firstRun?: string; during?: string } = {},
): Promise<DuringVisit | FirstRunVisit | PlainVisit> {
  const { firstRun, during } = job;
  let ctx: BrowserContext;
  if (engine === "webkit") {
    const dir = mkdtempSync(join(tmpdir(), "measure-startup-"));
    profiles.push(dir);
    // a profile on disk: Playwright's in-memory WebKit context drops the Cache API on a reload
    ctx = await webkit.launchPersistentContext(dir);
  } else ctx = await browser.newContext();

  await ctx.addInitScript(watchEngine);
  await ctx.addInitScript(`window.__runAndTime = ${runAndTime.toString()};`);
  if (firstRun) await ctx.addInitScript(runAtReady, { code: CODES[firstRun], delayMs: firstRunDelayMs });

  // to see that the throttle reaches the worker's fetch
  const partRequests: PartRequest[] = [];
  ctx.on("requestfinished", async (req) => {
    if (!req.url().includes("graphics.brotli.bin")) return;
    const sizes = await req.sizes().catch(() => null);
    const t = req.timing();
    partRequests.push({
      bytes: sizes?.responseBodySize ?? null,
      requestToEndMs: t.responseEnd >= 0 ? Math.round(t.responseEnd) : null,
      firstByteMs: t.responseStart >= 0 ? Math.round(t.responseStart) : null,
      fromServiceWorkerOrCache: (await req.response())?.fromServiceWorker() ?? null,
    });
  });

  const page = await ctx.newPage();
  if (net.mbps) {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: net.latency,
      downloadThroughput: net.mbps * BYTES_PER_S_PER_MBPS,
      uploadThroughput: net.mbps * BYTES_PER_S_PER_MBPS,
    });
  }

  // such as "download 12.0s, decompress 0.6s, ..."
  const notes: string[] = [];

  // such as "[dofile] graphics part: landed ..."
  const partNotes: string[] = [];
  page.on("console", (m) => {
    if (m.text().includes("[dofile] snapshot start")) notes.push(m.text().replace("[dofile] snapshot start: ", ""));
    if (m.text().includes("[dofile] graphics part")) partNotes.push(m.text().replace("[dofile] ", ""));
  });

  const partLine = async (what: string, from = 0, limitMs = WAIT_LIMIT_MS) => {
    const t = Date.now();
    while (!partNotes.slice(from).some((n) => n.startsWith(`graphics part: ${what}`))) {
      if (Date.now() - t > limitMs) throw new Error(`no "graphics part: ${what}" line in ${limitMs / 1000} s`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };

  // ?test gives the state for a failure's message
  const url = `${base}/?test${mode === "snapshot" ? "" : "&snapshot=0"}`;
  served.bytes = 0;
  await page.goto(url);
  const cold = await secondsToReady(page);
  const coldBytes = served.bytes; // at ready, when a lazy build's part may not be in yet

  if (during) {
    if (!lazy) throw new Error("--during-import needs a lazy build (a graphics part in start-files.json)");
    await partLine("landed");
    const coldParts = partNotes.length;

    await page.reload();
    const warm = await secondsToReady(page);

    const t = Date.now();
    await partLine("written", coldParts); // the import's idle steps follow
    const writtenAtMs = Date.now() - t;

    await new Promise((resolve) => setTimeout(resolve, importDelayMs));
    const warmedBeforeSubmit = partNotes.slice(coldParts).some((n) => n.startsWith("graphics part: warmed"));
    const x = await page.evaluate((code) => window.__runAndTime(code), CODES[during]);
    await partLine("warmed", coldParts, WARMED_NOTES_LIMIT_MS).catch(() => {}); // only for its notes
    await ctx.close();
    return {
      ready: warm,
      writtenAtMs,
      importDelayMs,
      warmedBeforeSubmit,
      result: sec(x.resultAt - x.t0),
      image: x.imageAt ? sec(x.imageAt - x.t0) : null,
      rc: x.rc,
      images: x.images,
      coldPartNotes: partNotes.slice(0, coldParts),
      warmPartNotes: partNotes.slice(coldParts),
      partRequests,
    };
  }

  if (firstRun) {
    await page.waitForFunction(() => window.__firstRun, null, { timeout: WAIT_LIMIT_MS });
    const r = (await page.evaluate(() => window.__firstRun))!;

    if (lazy) await partLine("landed");
    const coldParts = partNotes.length;

    await page.reload();
    const warm = await secondsToReady(page);
    await page.waitForFunction(() => window.__firstRun, null, { timeout: WAIT_LIMIT_MS });
    const w = (await page.evaluate(() => window.__firstRun))!;

    // only for its notes
    if (lazy) await partLine("warmed", coldParts);
    await ctx.close();

    const timed = (x: Timed, ready: number): FirstRunTimes => ({
      ready,
      result: sec(x.resultAt),
      image: x.imageAt ? sec(x.imageAt) : null,
      submittedAt: sec(x.t0),
      sinceSubmit: { result: sec(x.resultAt - x.t0), image: x.imageAt ? sec(x.imageAt - x.t0) : null },
      rc: x.rc,
      images: x.images,
    });

    return {
      ...timed(r, cold),
      partNote: partNotes[0],
      coldPartNotes: partNotes.slice(0, coldParts),
      partRequests,
      warm: timed(w, warm),
      warmPartNotes: partNotes.slice(coldParts),
    };
  }

  if (lazy) await partLine("landed");
  const coldParts = partNotes.length;

  await page.reload();
  const warm = await secondsToReady(page);

  // after the part is imported, so this is the graph alone
  if (lazy) await partLine("warmed", coldParts);
  const g = await page.evaluate((code) => window.__runAndTime(code), GRAPH);
  await ctx.close();
  return {
    cold,
    warm,
    coldBytesFromHost: coldBytes,
    coldNote: notes[0],
    warmNote: notes[1],
    coldPartNotes: partNotes.slice(0, coldParts),
    warmPartNotes: partNotes.slice(coldParts),
    partRequests,
    warmGraph: {
      rc: g.rc,
      images: g.images,
      result: sec(g.resultAt - g.t0),
      image: g.imageAt ? sec(g.imageAt - g.t0) : null,
    },
  };
}

const firstRuns = arg("--first-run", "").split(",").filter(Boolean);
const duringRuns = arg("--during-import", "").split(",").filter(Boolean);
const jobs: ({ key: string; firstRun: string } | { key: string; during: string })[] = [
  ...firstRuns.map((f) => ({ key: f, firstRun: f })),
  ...duringRuns.map((f) => ({ key: `import-${f}`, during: f })),
];
type Cell = {
  cold: number[];
  warm: number[];
  coldBytesFromHost: number;
  coldNotes: string[];
  warmNotes: (string | undefined)[];
  visits: Pick<PlainVisit, "coldPartNotes" | "warmPartNotes" | "partRequests" | "warmGraph">[];
  medianCold?: number;
  medianWarm?: number;
};
const grid = <C>(cell: () => C): Record<string, Record<string, C>> =>
  Object.fromEntries(modes.map((m) => [m, Object.fromEntries(nets.map((n) => [n.key, cell()]))]));
const jobResults = grid(() => Object.fromEntries(jobs.map((j) => [j.key, [] as (DuringVisit | FirstRunVisit)[]])));
const cells = grid(
  (): Cell => ({ cold: [], warm: [], coldBytesFromHost: 0, coldNotes: [], warmNotes: [], visits: [] }),
);
const results = jobs.length ? jobResults : cells;
for (let rep = 1; rep <= reps; rep++) {
  for (const net of nets) {
    for (const mode of modes) {
      if (jobs.length) {
        for (const job of jobs) {
          if ("during" in job) {
            const r = await visit(mode, net, job);
            jobResults[mode][net.key][job.key].push(r);
            console.log(
              `rep ${rep}  ${net.label.padEnd(16)} ${mode.padEnd(8)} ${job.key.padEnd(14)} ready ${r.ready.toFixed(2)} s  sent ${r.importDelayMs} ms after "written" (warmed already: ${r.warmedBeforeSubmit})  result ${r.result.toFixed(2)} s  image ${r.image ?? "-"}  rc ${r.rc} images ${r.images} | ${r.warmPartNotes.join("; ")}`,
            );
            continue;
          }

          const r = await visit(mode, net, job);
          jobResults[mode][net.key][job.key].push(r);
          console.log(
            `rep ${rep}  ${net.label.padEnd(16)} ${mode.padEnd(8)} ${job.key.padEnd(7)} cold: ready ${r.ready.toFixed(2)} s  result ${r.result.toFixed(2)} s  image ${r.image ?? "-"}  rc ${r.rc} images ${r.images} | warm: ready ${r.warm.ready.toFixed(2)} s  result ${r.warm.result.toFixed(2)} s  image ${r.warm.image ?? "-"}  rc ${r.warm.rc} images ${r.warm.images}  part ${(r.coldPartNotes ?? []).join("; ")} | ${(r.warmPartNotes ?? []).join("; ")}  req ${JSON.stringify(r.partRequests)}`,
          );
        }
        continue;
      }

      const r = await visit(mode, net);
      const cell = cells[mode][net.key];

      cell.cold.push(r.cold);
      cell.warm.push(r.warm);
      cell.coldBytesFromHost = r.coldBytesFromHost;
      if (r.coldNote) {
        cell.coldNotes.push(r.coldNote);
        cell.warmNotes.push(r.warmNote);
      }

      cell.visits.push({
        coldPartNotes: r.coldPartNotes,
        warmPartNotes: r.warmPartNotes,
        partRequests: r.partRequests,
        warmGraph: r.warmGraph,
      });

      console.log(
        `rep ${rep}  ${net.label.padEnd(16)} ${mode.padEnd(8)} cold ${r.cold.toFixed(2)} s  warm ${r.warm.toFixed(2)} s  (host sent ${(r.coldBytesFromHost / 1e6).toFixed(1)} MB on the cold visit)  warm graph ${JSON.stringify(r.warmGraph)}  part ${(r.coldPartNotes ?? []).join("; ")} | ${(r.warmPartNotes ?? []).join("; ")}  req ${JSON.stringify(r.partRequests)}`,
      );
    }
  }
}

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

for (const m of modes)
  for (const n of nets) {
    const c = cells[m][n.key];
    if (jobs.length) continue;
    c.medianCold = median(c.cold);
    c.medianWarm = median(c.warm);
  }

const list = startList;
writeFileSync(
  out,
  JSON.stringify(
    {
      measured: new Date().toISOString().slice(0, 10),
      browser: `${BROWSER_NAMES[engine] ?? "Chromium"} ${browser.version()}`,
      reps,
      firstRunDelayMs,
      networks: nets.map((n) => ({ key: n.key, label: n.label })),
      snapshot: {
        built: list.built,
        compressedMB: Object.values(list.snapshot!).reduce((s, f) => s + f.size, 0) / 1e6,
      },
      results,
    },
    null,
    1,
  ),
);
console.log(`written to ${out}`);
await browser.close();
for (const dir of profiles) rmSync(dir, { recursive: true, force: true });
server.close();
