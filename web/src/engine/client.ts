// The transport: the page's side of the engine worker (worker.ts), and the build's start files before a worker exists.
// It decides nothing: the controller calls it when the state machine says, and it answers with events.
// One worker is live at a time, known by its ticket.

import type {
  About,
  Build,
  ClientError,
  Downloaded,
  FromWorker,
  GraphicsProgress,
  MountArgs,
  Op,
  Ops,
  Progress,
  ReadOps,
  RunResult,
  SnapshotFile,
  StartFiles,
  Startup,
  Wheel,
} from "./types.ts";
import { SIGINT } from "./types.ts";

import type { PartEvent, PartFacts, PartFetch } from "./lazy-part.ts";
import {
  failPart,
  landPart,
  PART_HEADER,
  partReason,
  partRegion,
  partStep,
  readOwnPart,
  retryPart,
} from "./lazy-part.ts";
import type { Ending, Reply } from "./machine.ts";
import type { SeqRegion } from "./seqlock.ts";
import { isStorageRefusal, openCache } from "./snapshot.ts";
import type { FileStore } from "./store.ts";

const SIGINT_REPEAT_MS = 100;

type StartFile = StartFiles["files"][number];
/**
 * The snapshot's graphics part, which arrives after the engine is ready. The page downloads it, because a worker busy in
 * Python cannot advance a fetch, and hands it over in shared memory, so a graph already waiting in Python sees it land.
 * Without cross-origin isolation there is no shared memory (`region` is null) and the part is an ordinary start file.
 */
type GraphicsPart = PartFacts & {
  built: number;
  file: SnapshotFile;
  url: string;
  heapURL: string;
  sab: SharedArrayBuffer | null;
  region: SeqRegion | null;
};
function graphicsProgress(part: GraphicsPart): GraphicsProgress {
  const total = part.file.size;
  const now = part.region && readOwnPart(part.region);
  if (now?.state === "landed") return { state: "landed", received: total, total };
  if (now?.state === "failed") return { state: "failed", received: 0, total, error: now.reason };
  return { state: part.fetch?.downloading ? "fetching" : "pending", received: part.fetch?.received ?? 0, total };
}
type Pending = { resolve: (value: any) => void; reject: (error: ClientError) => void; onLog?: (text: string) => void };
type Facts = { about: About; startup: Startup; storeError: Startup["storeError"] | null };
type Live = {
  ticket: number;
  worker: Worker;
  pending: Map<number, Pending>;
  interrupt: Int32Array<SharedArrayBuffer> | null;
  run: object | null; // identifies the run sent last, until it answers
  facts: Facts | null;
  ended: ClientError | null;
};

const fail = (message: string, kind: ClientError["kind"], more: Partial<ClientError> = {}): ClientError =>
  Object.assign(new Error(message), { kind, ...more });
const aborted = (signal: AbortSignal) =>
  signal.reason?.name === "AbortError"
    ? signal.reason
    : new DOMException(String(signal.reason?.message ?? signal.reason ?? "aborted"), "AbortError");

async function dropUnlisted(cache: Cache, list: StartFiles & { base: string }): Promise<void> {
  const keep = new Set(list.files.filter((f) => f.download).map((f) => new URL(f.path, list.base).href));
  const graphics = list.snapshot?.graphics;
  if (graphics) keep.add(new URL(`snapshot/${graphics.name}`, list.base).href);
  try {
    for (const request of await cache.keys()) if (!keep.has(request.url)) await cache.delete(request);
  } catch (e: any) {
    console.warn(`[dofile] could not drop the old start files: ${e?.message ?? e}`);
  }
}

function reasonOf({ name, type }: { name?: string; type?: string }): "download" | "memory" | "unknown" {
  if (name === "DownloadError") return "download";
  // every Python exception has the name PythonError; its class is `type`
  if (name === "RangeError" || type === "MemoryError") return "memory";
  return "unknown";
}

// Three interfaces, by who may call: anyone may read, only the controller's effects change the engine, and the build's
// files need no engine at all.
export interface Reader {
  query<K extends keyof ReadOps>(op: K, args?: ReadOps[K]["args"]): Promise<ReadOps[K]["result"]>;
}
export interface Lifecycle {
  start(ticket: number, build: Build | null, reply: Reply<"start-worker">): void;
  end(ticket: number, ending: Ending): void;
  run(ticket: number, args: Ops["run"]["args"], onLog: (text: string) => void): Promise<RunResult>;
  interrupt(ticket: number): void;
}
export interface Builds {
  cached(): Promise<boolean>;
  download(o: { onProgress?: (p: Progress) => void; signal?: AbortSignal }): Promise<Downloaded>;
  build(): Promise<Build | null>;
  forgetDownload(): Promise<void>;
  onGraphics?(listener: (p: GraphicsProgress) => void): () => void;
}

export class EngineClient implements Reader, Lifecycle, Builds {
  declare createWorker: () => Worker;
  declare wheel: Wheel;
  declare extraWheels: Wheel[];
  declare buildId: string | undefined;
  declare indexURL: string | undefined;
  declare snapshotURL: string | undefined;
  declare brotli: string | undefined;
  declare memcap: number | undefined;
  declare store: Pick<FileStore, "attach"> | null;
  declare startFiles: string | (StartFiles & { base?: string }) | undefined;
  declare fetch: typeof globalThis.fetch;
  declare caches: CacheStorage | null | undefined;
  declare wasm: object | null | undefined;
  declare lastId: number;
  #live: Live | null = null;
  #startFailed = false;
  #graphics: GraphicsPart | null = null;
  #graphicsListeners = new Set<(p: GraphicsProgress) => void>();

  constructor({
    createWorker,
    wheel,
    extraWheels = [],
    buildId,
    indexURL,
    snapshotURL,
    brotli,
    memcap,
    store = null,
    startFiles = undefined,
    fetch = (...a) => globalThis.fetch(...a),
    caches = globalThis.caches,
    wasm = globalThis.WebAssembly,
  }: {
    createWorker: () => Worker;
    wheel: Wheel;
    extraWheels?: Wheel[];
    buildId?: string;
    indexURL?: string;
    snapshotURL?: string; // ends in "/"
    brotli?: string;
    memcap?: number; // MiB
    store?: Pick<FileStore, "attach"> | null;
    startFiles?: string | (StartFiles & { base?: string });
    fetch?: typeof globalThis.fetch;
    caches?: CacheStorage | null;
    wasm?: object | null;
  }) {
    Object.assign(this, {
      createWorker,
      wheel,
      extraWheels,
      buildId,
      indexURL,
      snapshotURL,
      brotli,
      memcap,
      store,
      startFiles,
      fetch,
      caches,
      wasm,
    });
    this.lastId = 0;
  }

  get worker(): Worker | null {
    return this.#live?.worker ?? null;
  }

  get about(): About | null {
    return this.#live?.facts?.about ?? null;
  }
  get startup(): Startup | null {
    return this.#live?.facts?.startup ?? null;
  }
  get storeError(): Startup["storeError"] | null {
    return this.#live?.facts?.storeError ?? null;
  }

  // ---- Builds ----

  async fetchStartFiles(signal: AbortSignal | undefined = undefined): Promise<StartFiles & { base: string }> {
    if (typeof this.startFiles !== "string") return { base: globalThis.location?.href, ...this.startFiles! };
    try {
      const res = await this.fetch(this.startFiles, { cache: "no-cache", signal });
      if (!res.ok) throw new Error(`${res.status}`);
      return { base: this.startFiles, ...(await res.json()) };
    } catch (e: any) {
      if (signal?.aborted) throw aborted(signal);
      throw fail(`${this.startFiles}: ${e?.message ?? e}`, "failed", { reason: "download" });
    }
  }

  checkBuild(list: StartFiles): void {
    if (this.buildId && list.buildId !== this.buildId) {
      throw fail(
        `dofile was updated: reload the page (the site's start files are of the build ${String(list.buildId).slice(0, 12)}, ` +
          `this page of ${this.buildId.slice(0, 12)}; in development: \`npm run snapshot\` if the snapshot is stale (the dev server's ` +
          "console says), else restart the dev server)",
        "updated",
      );
    }
  }

  #buildOf(list: StartFiles): Build {
    const none = () =>
      fail("no snapshot in this build: run `npm run snapshot` in web/", "failed", { reason: "unknown" });
    if (!list.built) throw none();
    this.checkBuild(list);
    if (!list.snapshot) throw none();
    return { built: list.built, files: list.snapshot };
  }

  /**
   * Fetched again for every restart: the Cache may have been evicted since the first start, and the worker would then
   * load whatever build the site has now.
   */
  async build(): Promise<Build | null> {
    if (!this.snapshotURL) return null;
    return this.#buildOf(await this.fetchStartFiles());
  }

  async cached(): Promise<boolean> {
    try {
      if (!this.snapshotURL || !this.caches) return false;
      const list = await this.fetchStartFiles();
      const name = `dofile-snapshot-${list.built}`;

      // has() first: open() would create the Cache
      if (!list.built || !(await this.caches.has(name))) return false;
      const cache = await this.caches.open(name);
      for (const f of list.files) if (f.download && !(await cache.match(new URL(f.path, list.base).href))) return false;

      const part = list.snapshot && this.#graphicsOf({ built: list.built, files: list.snapshot });
      return !part || Boolean(part.region) || Boolean(await cache.match(part.url));
    } catch {
      return false;
    }
  }

  async forgetDownload(): Promise<void> {
    try {
      for (const name of (await this.caches?.keys()) ?? [])
        if (name.startsWith("dofile-snapshot-")) await this.caches!.delete(name);
    } catch (e: any) {
      console.warn(`[dofile] could not delete the downloaded start files: ${e?.message ?? e}`);
    }
  }

  async download({
    onProgress = (_progress) => {},
    signal = undefined,
  }: {
    onProgress?: (progress: Progress) => void;
    signal?: AbortSignal;
  } = {}): Promise<Downloaded> {
    if (!this.snapshotURL) return { cached: false, why: "the normal start loads from the CDN", build: null };
    if (signal?.aborted) throw aborted(signal);

    const list = await this.fetchStartFiles(signal);
    const build = this.#buildOf(list);
    if (!this.caches) return { cached: false, why: "there is no Cache API here (not a secure context?)", build };

    let cache: Cache;
    try {
      cache = await openCache(this.caches, build.built);
    } catch (e: any) {
      if (isStorageRefusal(e)) return { cached: false, why: `${e.name}: ${e.message}`, build };
      throw fail(String(e?.message ?? e), "failed", { reason: "unknown" });
    }

    // a live worker may be reading this Cache
    if (!this.#live) await dropUnlisted(cache, list);

    const part = this.#graphicsOf(build);
    if (part?.region) this.#showGraphics(part);

    const files = list.files.filter((f) => f.download);
    if (part && !part.region)
      files.push({ path: part.url, size: part.file.size, compressed: part.file.size, download: true });
    const total = list.download - (part?.region ? part.file.size : 0);
    const got = new Map<StartFile, number>();
    let received = 0;
    let last = -1;

    const count = (f: StartFile, bytes: number) => {
      // a fetch gives decoded bytes; the total counts compressed ones
      const scaled = Math.round(Math.min(bytes / (f.size || 1), 1) * f.compressed);
      received += scaled - (got.get(f) ?? 0);
      got.set(f, scaled);
      if (received !== last) {
        last = received;
        onProgress({ received, total });
      }
    };

    onProgress({ received, total });

    const stop = new AbortController();
    const abort = () => stop.abort(signal!.reason);
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort);

    const one = async (f: StartFile) => {
      const url = new URL(f.path, list.base).href;
      if (await cache.match(url)) return count(f, f.size);

      // after a failed start the HTTP cache may hold damaged bytes, which a revalidation (304) would return again
      const res = await this.fetch(url, { signal: stop.signal, cache: this.#startFailed ? "reload" : "no-cache" });
      if (!res.ok) throw fail(`${url}: ${res.status}`, "failed", { reason: "download" });

      const chunks: Uint8Array<ArrayBuffer>[] = [];
      const reader = res.body!.getReader();
      let n = 0;
      for (;;) {
        const { done, value } = await reader.read();

        // a browser may still hand over what it had buffered before the abort
        stop.signal.throwIfAborted();
        if (done) break;
        chunks.push(value);
        n += value.length;
        count(f, n);
      }

      // some hosts answer a missing file with an HTML page and status 200
      if (n !== f.size)
        throw fail(`${url}: ${n} bytes arrived, the build's list says ${f.size}`, "failed", { reason: "download" });

      // a browser compiles a .wasm while it arrives only when it has this type
      const type = f.path.endsWith(".wasm")
        ? "application/wasm"
        : (res.headers.get("Content-Type") ?? "application/octet-stream");
      await cache.put(url, new Response(new Blob(chunks), { headers: { "Content-Type": type } }));
    };

    const failed = (e: any): never => {
      if (signal?.aborted) throw aborted(signal);
      stop.abort(e);
      throw e?.kind || isStorageRefusal(e) ? e : fail(String(e?.message ?? e), "failed", { reason: "download" });
    };

    try {
      await Promise.all(files.map((f) => one(f).catch(failed)));
    } catch (e: any) {
      if (isStorageRefusal(e)) return { cached: false, why: `${e.name}: ${e.message}`, build };
      throw e;
    } finally {
      signal?.removeEventListener("abort", abort);
    }

    this.#wantGraphics(build);
    return { cached: true, received, total, build };
  }

  // ---- a lazy snapshot's graphics part (docs/lazy-matplotlib.md) ----

  onGraphics(listener: (p: GraphicsProgress) => void): () => void {
    this.#graphicsListeners.add(listener);
    if (this.#graphics) listener(graphicsProgress(this.#graphics));
    return () => this.#graphicsListeners.delete(listener);
  }

  #graphicsOf(build: Build | null): GraphicsPart | null {
    const file = build?.files.graphics;
    if (!build || !file || !this.snapshotURL) return null;

    if (this.#graphics?.built !== build.built) {
      const at = (name: string) => new URL(`${this.snapshotURL}${name}`, globalThis.location?.href).href;
      const sab = typeof SharedArrayBuffer === "undefined" ? null : new SharedArrayBuffer(PART_HEADER + file.size);
      this.#graphics = {
        built: build.built,
        file,
        url: at(file.name),
        heapURL: at(build.files.snapshot.name),
        sab,
        region: sab && partRegion(sab),
        fetch: null,
        fresh: false,
        damagedCopy: null,
        listening: false,
      };
    }
    return this.#graphics;
  }

  #showGraphics(part: GraphicsPart) {
    if (this.#graphics !== part) return;
    const p = graphicsProgress(part);
    for (const f of this.#graphicsListeners) f(p);
  }

  // The region's only writer, so the worker and the listeners hear of every change.
  #writePart(part: GraphicsPart, write: () => void) {
    write();
    const live = this.#live;
    if (live && !live.ended) this.#send(live, "graphics", undefined).catch(() => {});
    this.#showGraphics(part);
  }

  #wantGraphics(build: Build | null): void {
    const part = this.#graphicsOf(build);
    if (part) this.#partEvent(part, { type: "want" });
  }

  #partEvent(part: GraphicsPart, event: PartEvent): void {
    const region = part.region;
    const fromFetch = event.type === "fetched" || event.type === "fetch-failed";
    // A fetch reports to its own part even after a newer build replaced it: a worker of the older build may be waiting on
    // that region.
    if (!region || (!fromFetch && this.#graphics !== part)) return;

    const listening = part.listening;
    const step = partStep(readOwnPart(region), part, event);
    Object.assign(part, step.facts);

    if (step.effect === "retry") this.#writePart(part, () => retryPart(region));
    if (step.effect === "land" && event.type === "fetched") this.#writePart(part, () => landPart(region, event.bytes));
    if (step.effect === "fail" && event.type === "fetch-failed")
      this.#writePart(part, () => failPart(region, partReason(event.why)));
    if (step.effect === "fail-damaged") {
      const why = "the graphics files arrived damaged twice in a row; they are fetched again when next needed";
      void this.#uncache(part);
      console.warn(`[dofile] graphics part: ${why}`);
      this.#writePart(part, () => failPart(region, partReason(why)));
    }

    if ((step.effect === "fetch" || step.effect === "retry") && part.fetch) void this.#fetchGraphics(part, part.fetch);
    if (part.listening && !listening)
      globalThis.addEventListener?.("online", () => this.#partEvent(part, { type: "online" }), { once: true });
  }

  async #uncache(part: GraphicsPart): Promise<void> {
    if (!this.caches || part.url.startsWith("file:")) return;
    try {
      await (await openCache(this.caches, part.built)).delete(part.url);
    } catch {}
  }

  async #fetchGraphics(part: GraphicsPart, fetch: PartFetch): Promise<void> {
    const fresh = part.fresh;
    const t0 = performance.now();

    let cache: Cache | null = null;
    try {
      if (this.caches && !part.url.startsWith("file:")) cache = await openCache(this.caches, part.built);
    } catch (e: any) {
      if (!isStorageRefusal(e)) console.warn(`[dofile] graphics part: no Cache (${e?.message ?? e})`);
    }

    let hit: Response | undefined;
    let bytes: Uint8Array<ArrayBuffer> | null = null;
    let why = "";
    try {
      if (fresh) await cache?.delete(part.url).catch(() => {});
      hit = await cache?.match(part.url);
      if (hit) bytes = new Uint8Array(await hit.arrayBuffer());
      else {
        fetch.downloading = true;
        this.#showGraphics(part);
        bytes = await this.#downloadGraphics(part, fetch, fresh);
        // cached only beside start files that are cached already
        if (cache && (await cache.match(part.heapURL)))
          await cache
            .put(part.url, new Response(bytes, { headers: { "Content-Type": "application/octet-stream" } }))
            .catch((e: any) => console.warn(`[dofile] graphics part not cached: ${e?.name}: ${e?.message}`));
      }
      if (bytes.length !== part.file.size)
        throw new Error(`${part.url}: ${bytes.length} bytes arrived, the build's list says ${part.file.size}`);
    } catch (e: any) {
      why = `the graphics files could not be downloaded (${e?.message ?? e}); they are fetched again when next needed`;
    }

    if (!why && bytes) {
      console.info(
        `[dofile] graphics part: landed (${hit ? "cache" : "network"}) ${((performance.now() - t0) / 1000).toFixed(2)}s, ${bytes.length} bytes`,
      );
      this.#partEvent(part, { type: "fetched", copy: fetch.copy, bytes });
      return;
    }

    console.warn(`[dofile] graphics part: ${why}`);
    this.#partEvent(part, { type: "fetch-failed", copy: fetch.copy, why });
  }

  async #downloadGraphics(part: GraphicsPart, fetch: PartFetch, fresh: boolean): Promise<Uint8Array<ArrayBuffer>> {
    if (part.url.startsWith("file:")) {
      const fsName = "node:fs/promises";
      return new Uint8Array(await (await import(/* @vite-ignore */ fsName)).readFile(new URL(part.url)));
    }

    // after damage, a revalidation (304) would return the same bytes
    const res = await this.fetch(part.url, { cache: fresh ? "reload" : "no-cache" });
    if (!res.ok) throw new Error(`${part.url}: ${res.status}`);

    const out = new Uint8Array(part.file.size);
    const reader = res.body!.getReader();
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.length > out.length) throw new Error(`${part.url}: more bytes than the build's list says`);
      out.set(value, n);
      n += value.length;
      fetch.received = n;
      this.#showGraphics(part);
    }
    return out.subarray(0, n);
  }

  #workerSaysGraphics(part: GraphicsPart, m: Extract<FromWorker, { graphics: string }>) {
    this.#partEvent(part, { type: m.graphics, copy: m.copy });
  }

  // ---- Lifecycle: only the effect performer calls these ----

  /**
   * Three calls, in order: `mount` shows the files, `boot` loads the engine, `startup` reports on it. `reply` stays bound to
   * this worker's ticket for its whole life, so what an ended worker still says is dropped by the machine, not here.
   */
  start(ticket: number, build: Build | null, reply: Reply<"start-worker">): void {
    if (this.#live) throw new Error(`start(${ticket}): worker ${this.#live.ticket} is still live`);
    if (!this.wasm) {
      reply({ type: "start-failed", reason: "no-wasm", detail: "this browser has no WebAssembly support" });
      return;
    }

    let worker: Worker;
    try {
      worker = this.createWorker();
    } catch (e: any) {
      reply({ type: "start-failed", reason: "unknown", detail: String(e?.message ?? e) });
      return;
    }

    const live: Live = {
      ticket,
      worker,
      pending: new Map(),
      facts: null,
      ended: null,
      interrupt: typeof SharedArrayBuffer === "undefined" ? null : new Int32Array(new SharedArrayBuffer(4)),
      run: null,
    };
    this.#live = live;

    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if ("stage" in data) return reply({ type: "stage", stage: data.stage });
      if ("folderError" in data)
        return reply({ type: "crashed", cause: "folder", reason: "unknown", detail: data.folderError });

      if ("uncaught" in data) {
        const { message, ...error } = data.uncaught;
        const detail = message ? `${error.name}: ${message}` : error.name;
        return reply({ type: "crashed", cause: "error", reason: reasonOf(error), detail });
      }

      if ("graphics" in data) {
        // this one is no reply, so the machine cannot drop it for an ended worker
        if (this.#live === live && this.#graphics) this.#workerSaysGraphics(this.#graphics, data);
        return;
      }

      const p = live.pending.get(data.id);
      if (!p) return;

      if ("log" in data) return p.onLog?.(data.log);

      live.pending.delete(data.id);
      if ("error" in data)
        p.reject(
          fail(data.error, "op", {
            name: data.name ?? "Error",
            ...(data.type && { type: data.type }),
            ...(data.saved && { saved: data.saved }),
          }),
        );
      else p.resolve(data.result);
    };

    worker.onerror = (e: any) => {
      const detail = e.message || "the engine's worker did not load";
      reply({ type: "crashed", cause: "error", reason: "unknown", detail });
    };

    // A failed sync leaves /work out of step with the store, so the worker is replaced: a new one copies the whole store.
    // A sync that end() cuts needs nothing: its journal row stays.
    const sync = () => {
      this.#send(live, "sync", undefined).catch((e: ClientError) => {
        if (e.kind === "op") reply({ type: "crashed", cause: "folder", reason: "unknown", detail: e.message });
      });
    };

    const onClosed = () =>
      reply({ type: "crashed", cause: "storage", reason: "unknown", detail: "the browser closed the file storage" });
    this.store?.attach(sync, { onClosed });

    const mount: MountArgs =
      build && this.snapshotURL
        ? {
            indexURL: this.indexURL,
            brotli: this.brotli,
            memcap: this.memcap,
            snapshot: this.snapshotURL,
            built: build.built,
            files: build.files,
          }
        : { indexURL: this.indexURL, brotli: this.brotli, memcap: this.memcap };

    const part = this.#graphicsOf(build);

    const steps = async () => {
      await this.#send(live, "mount", mount);
      const about = await this.#send(live, "boot", {
        wheel: this.wheel,
        extraWheels: this.extraWheels,
        interruptBuffer: live.interrupt,
        ...(part && { graphics: { file: part.file, sab: part.sab } }),
      });
      const startup = await this.#send(live, "startup", undefined);
      return { about, startup };
    };

    steps().then(
      ({ about, startup }) => {
        if (live.ended) return;
        const storeError = startup?.storeError ?? null;

        // without the store the worker cannot clear the journal, so the page must stop adding to it
        if (storeError) this.store?.attach(null);

        // another tab, on a newer build, has upgraded the store
        if (storeError?.name === "VersionError")
          return reply({ type: "start-failed", reason: "updated", detail: storeError.message });

        live.facts = { about, startup, storeError };
        reply(storeError ? { type: "started", storeFailure: storeError.cause } : { type: "started" });
        this.#wantGraphics(build);
      },
      (e: ClientError) => {
        // any other kind came from end(), so the machine knows
        if (e.kind !== "op") return;
        this.#startFailed = true;
        reply({ type: "start-failed", reason: reasonOf(e), detail: e.message });
      },
    );
  }

  end(ticket: number, ending: Ending): void {
    const live = this.#live;
    if (!live) return; // a start can fail before its worker exists
    if (live.ticket !== ticket) throw new Error(`end(${ticket}): the live worker is ${live.ticket}`);
    this.#live = null;
    live.worker.terminate();
    this.store?.attach(null);
    live.ended = fail(ending.reason, ending.kind, ending.kind === "reset" ? { reset: ending.reset } : {});
    const pending = [...live.pending.values()];
    live.pending.clear();
    for (const p of pending) p.reject(live.ended);
  }

  async run(ticket: number, args: Ops["run"]["args"], onLog: (text: string) => void): Promise<RunResult> {
    const live = this.#live;
    if (live?.ticket !== ticket) return Promise.reject(fail("the engine is not running", "no-engine"));

    // an earlier Break was for the run before
    if (live.interrupt) Atomics.store(live.interrupt, 0, 0);

    const run = {};
    live.run = run;
    const sent = this.#send(live, "run", args, onLog);
    const done = () => {
      if (live.run === run) live.run = null;
    };
    sent.then(done, done);
    return sent;
  }

  interrupt(ticket: number): void {
    const live = this.#live;
    if (live?.ticket !== ticket || !live.interrupt) return;

    const buffer = live.interrupt;
    const run = live.run;
    Atomics.store(buffer, 0, SIGINT);
    if (!run) return;

    // Pyodide reads the buffer, then writes 0: a SIGINT stored between the two is lost (about 1 Break in 100 in WebKit). So
    // it is repeated until the run answers; one too many does no harm.
    const again = setInterval(() => {
      if (this.#live !== live || live.run !== run) clearInterval(again);
      else Atomics.store(buffer, 0, SIGINT);
    }, SIGINT_REPEAT_MS);
  }

  // ---- Reader ----

  async query<K extends keyof ReadOps>(op: K, args?: ReadOps[K]["args"]): Promise<ReadOps[K]["result"]> {
    if (!this.#live) return Promise.reject(fail("the engine is not running", "no-engine"));
    return this.#send(this.#live, op, args);
  }

  async #send<K extends Op>(
    live: Live,
    op: K,
    args: Ops[K]["args"] | undefined,
    onLog?: (text: string) => void,
  ): Promise<Ops[K]["result"]> {
    return new Promise((resolve, reject) => {
      if (live.ended) return reject(live.ended);
      const id = ++this.lastId;
      live.pending.set(id, { resolve, reject, onLog });
      live.worker.postMessage({ id, op, args });
    });
  }
}
