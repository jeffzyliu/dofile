import type { BrotliWasmType } from "brotli-wasm";
import { loadPyodide } from "pyodide";

import type { About, BootArgs, MountArgs, SnapshotFile, SnapshotFiles, Stage, Startup } from "./types.ts";
import { SIGINT } from "./types.ts";

import { MIB } from "./memcap.ts";
import type { CreateModule, SnapshotPy } from "./snapshot.ts";
import {
  hasNativeBrotli,
  isStorageRefusal,
  openCache,
  patchHeapMax,
  restoreOptions,
  unpackAsync,
  withHeapCap,
  writeGraphics,
} from "./snapshot.ts";
import { ROOT } from "./work-mirror.ts";

type Io = { stdout: (line: string) => void; stderr: (line: string) => void };
type StageOf = (id: Stage) => void;
const fetchJSON = async (url: string, cache?: Cache) =>
  JSON.parse(new TextDecoder().decode(await fetchBytes(url, cache)));

async function importLoader(
  url: string,
  cache: Cache | undefined,
  isFile: boolean,
  built: number,
): Promise<CreateModule> {
  if (isFile) return (await import(/* @vite-ignore */ `${url}?v=${built}`)).default;
  // from the bytes in the Cache, so the loader is not downloaded twice
  const blob = URL.createObjectURL(new Blob([await fetchBytes(url, cache)], { type: "text/javascript" }));
  try {
    return (await import(/* @vite-ignore */ blob)).default;
  } catch (e: any) {
    console.warn(`[dofile] the loader could not be imported from the cache (${e?.message ?? e}); using ${url}`);
    return (await import(/* @vite-ignore */ `${url}?v=${built}`)).default;
  } finally {
    URL.revokeObjectURL(blob);
  }
}

async function loadBrotli(): Promise<BrotliWasmType> {
  // the browser entry fetches its wasm by URL, which Node cannot do for a file
  if (typeof process !== "undefined" && process.versions?.node) {
    return process.getBuiltinModule("node:module").createRequire(import.meta.url)("brotli-wasm");
  }
  return (await import("brotli-wasm")).default;
}

async function loadFromSnapshot(
  base: string,
  built: number,
  files: SnapshotFiles,
  indexURL: string | undefined,
  io: Io,
  brotliMode: string | undefined,
  capBytes: number,
  stage: StageOf,
) {
  const t0 = performance.now();
  let last = t0;
  const laps: string[] = [];

  const secs: [string, number][] = [];
  const notCached: string[] = [];
  const isFile = base.startsWith("file:"); // the tests, in Node, which has no Cache API

  const refused = (e: any, url?: string) => {
    if (!isStorageRefusal(e)) throw e;
    const why = `${e.name}: ${e.message}${url ? ` (${url.split("/").pop()})` : ""}`;
    if (!isFile) {
      notCached.push(why);
      console.warn(`[dofile] snapshot not cached: ${why}`);
    }
  };

  const lap = (what: string) => {
    const t = performance.now();
    const s = (t - last) / 1000;
    laps.push(`${what} ${s.toFixed(2)}s`);
    secs.push([what, s]);
    last = t;
  };

  stage("download");
  const { snapshot: heapFile, bundle: bundleFile } = files;
  const cache = isFile ? undefined : await snapshotCache(built, refused);
  const hadCache = Boolean(cache) && Boolean(await cache!.match(`${base}${heapFile.name}`));
  const fetches = isFile ? { failed: new Promise(() => {}), restore() {} } : watchFetch({ cache });

  try {
    // cached compressed: about 42 MB, not 229
    const [heapPacked, dso, index, bundlePacked, create, brotli] = await Promise.all([
      fetchBytes(`${base}${heapFile.name}`, cache),
      fetchJSON(`${base}dso.json`, cache),
      fetchJSON(`${base}files.json`, cache),
      fetchBytes(`${base}${bundleFile.name}`, cache),
      importLoader(`${base}pyodide.asm.patched.mjs`, cache, isFile, built),
      loadBrotli(),
    ]);

    lap(hadCache ? "read from cache" : "download");
    stage("unpack");

    // brotli-wasm took 25 s for these on an iPhone. Node uses it all the same, so the tests run what the build checks.
    const native = !isFile && brotliMode !== "wasm" && hasNativeBrotli();

    const timed = async (
      file: SnapshotFile,
      packed: Uint8Array<ArrayBuffer>,
    ): Promise<[Uint8Array, number, "native" | "wasm" | "none"]> => {
      const t = performance.now();
      try {
        const [out, decoder] = await unpackAsync(brotli, packed, file, native);
        return [out, secondsSince(t), decoder];
      } catch (e: any) {
        // A RangeError is the browser refusing the memory, so the file is fine. Anything else may be damage, which
        // would stay in the Cache for every later start.
        if (e?.name !== "RangeError") await cache?.delete(`${base}${file.name}`).catch(() => {});
        throw e;
      }
    };

    const [heap, heapS, decoder] = await timed(heapFile, heapPacked);
    const [blob, sitePackagesS] = await timed(bundleFile, bundlePacked);
    lap("decompress");
    console.info(
      `[dofile] unpack with ${decoder}: heap ${heapS.toFixed(2)}s (${(heapFile.raw / 1e6 / heapS).toFixed(0)} MB/s out), ` +
        `site-packages ${sitePackagesS.toFixed(2)}s (${(bundleFile.raw / 1e6 / sitePackagesS).toFixed(0)} MB/s out), ` +
        `native brotli available ${hasNativeBrotli()}, hardwareConcurrency ${navigator.hardwareConcurrency}, deviceMemory ${(navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? "n/a"}`,
    );

    stage("python");
    const options = restoreOptions(capBytes ? withHeapCap(create, capBytes) : create, { heap, dso, index, blob }, lap);
    const loaded = (await Promise.race([loadPyodide({ indexURL, ...options, ...io }), fetches.failed])) as SnapshotPy;
    lap("copy the heap");
    console.info(
      `[dofile] snapshot start: ${laps.join(", ")}, total ${((performance.now() - t0) / 1000).toFixed(2)}s` +
        (notCached.length ? `, NOT CACHED: ${[...new Set(notCached)].join("; ")}` : ""),
    );

    // the laps in order: the download, the unpack, then the steps of the restore
    const [[fetched, fetchS], [, unpackS], ...rest] = secs;
    const summary = {
      fetched,
      fetchS,
      unpackS,
      heapS,
      sitePackagesS,
      decoder,
      restoreS: rest.reduce((a, [, s]) => a + s, 0),
      notCached: [...new Set(notCached)],
    };
    return { loaded, summary, brotli };
  } finally {
    fetches.restore();
  }
}

// Without a shared buffer the graphics part cannot arrive later, so it is one more file of the start.
async function writePartAtStart(
  py: SnapshotPy,
  file: SnapshotFile,
  { snapshotURL, built, brotliWasm, brotliMode }: PartSource,
): Promise<void> {
  const t0 = performance.now();
  const url = `${snapshotURL}${file.name}`;
  const isFile = snapshotURL.startsWith("file:");

  // a refusal was reported already, when the heap was read
  const cache = isFile
    ? undefined
    : await snapshotCache(built, (e) => {
        if (!isStorageRefusal(e)) throw e;
      });

  const packed = await fetchBytes(url, cache);
  const readS = secondsSince(t0);

  try {
    const tUnpack = performance.now();
    const native = !isFile && brotliMode !== "wasm" && hasNativeBrotli();

    const [raw, decoder] = await unpackAsync(brotliWasm!, packed, file, native);
    const unpackS = secondsSince(tUnpack);

    const tWrite = performance.now();
    const n = writeGraphics(py, raw);
    console.info(
      `[dofile] graphics part: written at the start (no shared buffer): read ${readS.toFixed(2)}s, unpack (${decoder}) ${unpackS.toFixed(2)}s; write ${n} files ${secondsSince(tWrite).toFixed(2)}s`,
    );
  } catch (e: any) {
    if (e?.name !== "RangeError") await cache?.delete(url).catch(() => {});
    throw e;
  }
}

const failedDownload = (message: string) => Object.assign(new Error(message), { name: "DownloadError" });

// A browser compiles a .wasm while it arrives only when it has this type.
function asWasm(res: Response, url: string): Response {
  if (!url.split("?")[0].endsWith(".wasm") || res.headers.get("Content-Type") === "application/wasm") return res;
  return new Response(res.body, { status: res.status, headers: { "Content-Type": "application/wasm" } });
}

async function importCapped(indexURL: string | undefined, bytes: number): Promise<CreateModule> {
  if (!indexURL) throw new Error("a memory cap on the normal boot needs the URL of Pyodide's runtime (indexURL)");
  const url = `${indexURL.endsWith("/") ? indexURL : `${indexURL}/`}pyodide.asm.mjs`;
  const src = patchHeapMax(new TextDecoder().decode(await fetchBytes(url)));
  const blob = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
  try {
    return withHeapCap((await import(/* @vite-ignore */ blob)).default, bytes);
  } finally {
    URL.revokeObjectURL(blob);
  }
}

/** src/dofile/browser.py. The answers are JSON text. */
export interface Browser {
  start(root: string): string;
  keep_breaks(putBack: () => void): void;
  lazy_graphics(wait: (ms: number) => string): void;
  graphics_written(): void;
  warm_graphics(start: number, count: number): number;
  run(
    code: string,
    images: boolean,
    freshLocals: boolean,
    plotTheme: string | undefined,
    onOutput: (text: string) => void,
  ): string;
  describe(vars: string | undefined, offset: number, limit: number | undefined): string;
  describe_file(path: string): string;
  matrix(name: string): string;
  macros(): string;
  browse(vars: string | undefined, offset: number, limit: number): string;
  memory(): string;
}
export type GraphicsArgs = NonNullable<BootArgs["graphics"]>;
export type PartSource = {
  snapshotURL: string;
  built: number;
  brotliWasm: BrotliWasmType | null;
  brotliMode: string | undefined;
};

export const secondsSince = (t: number) => (performance.now() - t) / 1000;

// Reads the Cache but never writes it: download() in client.ts does, after checking each file's size.
export async function fetchBytes(url: string, cache?: Cache, init?: RequestInit): Promise<Uint8Array<ArrayBuffer>> {
  if (url.startsWith("file:")) {
    return new Uint8Array(await process.getBuiltinModule("node:fs/promises").readFile(new URL(url)));
  }

  const hit = await cache?.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());

  const res = await fetch(url, init).catch((e) => {
    throw e?.name === "DownloadError" ? e : failedDownload(`${url}: ${e?.message ?? e}`);
  });

  if (!res.ok) throw failedDownload(`${url}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function snapshotCache(built: number, refused: (e: any) => void): Promise<Cache | undefined> {
  if (typeof caches === "undefined") {
    refused(Object.assign(new Error("there is no Cache API here (not a secure context?)"), { name: "NoCacheAPI" }));
    return undefined;
  }
  try {
    return await openCache(caches, built);
  } catch (e) {
    refused(e);
    return undefined;
  }
}

// While Python starts, every fetch in this worker goes through here, for two reasons. Pyodide's loader cannot be handed
// the bytes of its .wasm, so they are slipped in from the Cache. And when that .wasm fails, the loader only logs it and
// waits forever, so `failed` rejects instead.
export function watchFetch({ cache }: { cache?: Cache } = {}): { failed: Promise<never>; restore: () => void } {
  const real = globalThis.fetch;
  const realInstantiate = WebAssembly.instantiateStreaming;

  let fail!: (error: Error) => void;
  const failed = new Promise<never>((_, reject) => {
    fail = reject;
  });
  failed.catch(() => {});

  globalThis.fetch = async (input: any, init?: RequestInit) => {
    const url = String(input?.url ?? input);
    if ((init?.method ?? input?.method ?? "GET") !== "GET") return real(input, init);

    const hit = await cache?.match(url).catch(() => undefined);
    if (hit) return asWasm(hit, url);

    let res: Response;
    try {
      res = await real(input, init);
    } catch (e: any) {
      const error = failedDownload(`${url}: ${e?.message ?? e}`);
      fail(error);
      throw error;
    }

    if (!res.ok) fail(failedDownload(`${url}: ${res.status}`));
    return asWasm(res, url);
  };

  if (realInstantiate)
    WebAssembly.instantiateStreaming = async (source, imports) => {
      try {
        return await realInstantiate.call(WebAssembly, source, imports);
      } catch (e: any) {
        // Firefox gives an AbortError, the others a TypeError
        const brokeOff = e?.name === "TypeError" || e?.name === "AbortError";
        fail(brokeOff ? failedDownload(`the engine's .wasm: ${e.message}`) : e);
        throw e;
      }
    };

  return {
    failed,
    restore: () => {
      globalThis.fetch = real;
      WebAssembly.instantiateStreaming = realInstantiate;
    },
  };
}

export async function startPython(
  { indexURL, snapshot: snapshotURL, built, files, brotli, memcap }: MountArgs,
  stage: StageOf,
  startup: Partial<Startup>,
): Promise<{ py: SnapshotPy; brotli: BrotliWasmType | null }> {
  if (!snapshotURL) stage("python");
  const io: Io = { stdout: (l) => console.log(l), stderr: (l) => console.warn(l) };
  const tRuntime = performance.now();
  const capBytes = (memcap ?? 0) * MIB;

  if (snapshotURL) {
    const {
      loaded,
      summary,
      brotli: wasm,
    } = await loadFromSnapshot(snapshotURL, built, files, indexURL, io, brotli, capBytes, stage);
    Object.assign(startup, { mode: "snapshot", ...summary });
    return { py: loaded, brotli: wasm };
  }

  const fetches = watchFetch();
  let py: SnapshotPy;
  try {
    const createPyodideModule = capBytes ? await importCapped(indexURL, capBytes) : undefined;
    py = (await Promise.race([
      loadPyodide({ indexURL, ...(createPyodideModule && { createPyodideModule }), ...io }),
      fetches.failed,
    ])) as SnapshotPy;
  } finally {
    fetches.restore();
  }

  Object.assign(startup, { mode: "normal", runtimeS: secondsSince(tRuntime) });
  return { py, brotli: null };
}

export async function startEngine(
  py: SnapshotPy,
  { wheel, extraWheels = [], interruptBuffer, graphics }: BootArgs,
  {
    snapshotStart,
    stage,
    startup,
    part,
    partWritten,
    lazyGraphics,
  }: {
    snapshotStart: boolean;
    stage: StageOf;
    startup: Partial<Startup>;
    part: PartSource;
    partWritten: (part: GraphicsArgs) => void;
    lazyGraphics: (browser: Browser, part: GraphicsArgs, sab: SharedArrayBuffer) => void;
  },
): Promise<{ browser: Browser; about: About }> {
  const tPackages = performance.now();
  if (!snapshotStart) {
    stage("packages");
    // No pandas: only `export sasxport` needs it, for 5 MB more and 2 s on a cold start.
    await py.loadPackage("micropip", { messageCallback: () => {} });

    const names = await Promise.all(
      [wheel, ...extraWheels].map(async (w) => {
        const name = typeof w === "string" ? w.split("/").at(-1) : w.name;
        const bytes = typeof w === "string" ? await fetchBytes(w) : w.bytes;
        py.FS.writeFile(`/tmp/${name}`, bytes);
        return `emfs:/tmp/${name}`;
      }),
    );

    py.globals.set("wheel_urls", py.toPy(names));
    await py.runPythonAsync(`import micropip; await micropip.install(list(wheel_urls))`);
  }

  if (!snapshotStart) startup.packagesS = secondsSince(tPackages);

  stage("engine");
  const tEngine = performance.now();
  const browser: Browser = py.pyimport("dofile.browser");
  const about = JSON.parse(browser.start(ROOT));

  const buffer = interruptBuffer ?? null;
  if (buffer) browser.keep_breaks(() => Atomics.store(buffer, 0, SIGINT));

  if (graphics?.sab) {
    lazyGraphics(browser, graphics, graphics.sab);
  } else if (graphics) {
    await writePartAtStart(py, graphics.file, part);

    // nothing waits here, but this also gives openpyxl the Pillow that was missing when it was imported
    browser.lazy_graphics(() => "");
    browser.graphics_written();
    partWritten(graphics);
  }

  startup.engineS = secondsSince(tEngine);
  return { browser, about };
}
