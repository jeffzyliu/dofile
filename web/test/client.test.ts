// The transport (src/engine/client.ts) alone: the counted download into the Cache and the build's list, on a stand-in
// fetch and Cache (Node has no Cache API), and the worker's messages, on a stand-in worker. The transport decides
// nothing: when a worker starts and ends is machine.test.ts. The workers are numbered 1, 2, 3 by the test (harness.ts).

import assert from "node:assert/strict";
import { test } from "node:test";

import type { GraphicsProgress, StartFiles } from "#engine/types.ts";

import type { Answer } from "#engine/machine.ts";

import { EngineClient } from "#engine/client.ts";
import { PART_FAILED, PART_HEADER, PART_LANDED } from "#engine/lazy-part.ts";
import type { FileStore } from "#engine/store.ts";

import { buildId } from "../scripts/build-id.ts";
import type { FakePort, Message, Post } from "./harness.ts";
import { fakeWorker, live, runOn, starts, startWorker } from "./harness.ts";
import { sleep, text, until as waitUntil } from "./helpers.ts";

type ClientOptions = ConstructorParameters<typeof EngineClient>[0];
/** What the stand-in fetch is called with. */
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// ---- download ----

function fakeCaches({ refuse = false } = {}) {
  const all = new Map<string, Map<string, Response>>(); // cache name -> Map(url -> Response)
  return {
    all,
    async keys() {
      return [...all.keys()];
    },
    async has(name: string) {
      return all.has(name);
    },
    async delete(name: string) {
      return all.delete(name);
    },
    async open(name: string) {
      if (!all.has(name)) all.set(name, new Map());
      const entries = all.get(name)!;
      return {
        async match(url: string) {
          return entries.get(url)?.clone();
        },
        async put(url: string, response: Response) {
          if (refuse) throw new DOMException("the quota has been exceeded", "QuotaExceededError");
          entries.set(url, response);
        },
        async keys() {
          return [...entries.keys()].map((url) => ({ url }));
        },
        async delete(request: string | { url: string }) {
          return entries.delete(typeof request === "string" ? request : request.url);
        },
      };
    },
  };
}

const BASE = "https://dofile.test/app/";
const content = (n: number, seed: number) => new Uint8Array(n).map((_, i) => (i * 7 + seed) % 256);
const FILES: Record<string, [Uint8Array<ArrayBuffer>, string]> = {
  // path -> [bytes, type]
  "snapshot/heap.bin": [content(10_000, 1), "application/octet-stream"],
  // a host that does not know the type
  "pyodide/pyodide.asm.wasm": [content(8_000, 2), "application/octet-stream"],
  "snapshot/dso.json": [content(600, 3), "application/json"],
};
const LIST = {
  built: 777,
  size: 19_100,
  compressed: 13_300,
  download: 13_100, // the page's own index.html (200) is not in it
  snapshot: {
    snapshot: { name: "heap.bin", raw: 40_000, size: 10_000 },
    bundle: { name: "bundle.bin", raw: 900, size: 300 },
  },
  files: [
    { path: "index.html", size: 500, compressed: 200, download: false }, // came with the page
    { path: "snapshot/heap.bin", size: 10_000, compressed: 10_000, download: true },
    { path: "pyodide/pyodide.asm.wasm", size: 8_000, compressed: 3_000, download: true },
    { path: "snapshot/dso.json", size: 600, compressed: 100, download: true },
  ],
};

// A fetch that sends each file in 1,000-byte pieces. `hold`: a path whose answer stops after its first piece until the
// request is aborted. `missing`: a path that is a 404. `offline`: a path whose fetch fails as with no network. `short`:
// a path that arrives 100 bytes short, with status 200. `calls`: the URLs asked for; `modes`: the cache mode of each.
function fakeFetch({
  hold,
  missing,
  offline,
  short,
}: {
  hold?: string;
  missing?: string;
  offline?: string;
  short?: string;
} = {}) {
  const calls: string[] = [];
  const modes: (RequestCache | undefined)[] = [];
  const signals = new Map<string, AbortSignal | null | undefined>(); // by path

  const fetch = async (url: string, { signal, cache }: RequestInit = {}) => {
    signals.set(url.slice(BASE.length), signal);
    calls.push(url);
    modes.push(cache);
    signal?.throwIfAborted();

    const path = url.slice(BASE.length);
    if (path === "start-files.json") return Response.json(LIST);
    if (path === offline) throw new TypeError("fetch failed");
    if (path === missing || !FILES[path]) return new Response("no", { status: 404 });

    const [whole, type] = FILES[path];
    const data = path === short ? whole.subarray(0, whole.length - 100) : whole;
    let at = 0;

    const body = new ReadableStream({
      async pull(controller) {
        if (at >= data.length) return controller.close();
        if (path === hold && at > 0) {
          return new Promise(() => {
            signal?.addEventListener("abort", () => controller.error(signal!.reason));
          });
        }

        await sleep(1);
        const from = at;
        at += 1000;
        controller.enqueue(data.subarray(from, at));
      },
    });

    signal?.addEventListener("abort", () => {
      try {
        body.cancel(signal!.reason).catch(() => {});
      } catch {
        /* locked: the reader gets the error */
      }
    });
    return new Response(body, { headers: { "Content-Type": type } });
  };
  return { fetch, calls, modes, signals };
}

const BUILD = { built: LIST.built, files: LIST.snapshot }; // what mount needs of the list
const noWorker = () => {
  throw new Error("download() must not start a worker");
};
const client = (fetch: Fetch, caches: object | null | undefined, more: Partial<ClientOptions> = {}) =>
  new EngineClient({
    createWorker: noWorker,
    wheel: "dofile.whl",
    snapshotURL: `${BASE}snapshot/`,
    startFiles: { base: `${BASE}start-files.json`, ...LIST } as StartFiles & { base: string },
    fetch: fetch as typeof globalThis.fetch,
    caches: caches as CacheStorage | null | undefined,
    ...more,
  });
const cached = async (caches: ReturnType<typeof fakeCaches>, name = "dofile-snapshot-777") =>
  [...(caches.all.get(name) ?? new Map()).keys()].map((u) => u.slice(BASE.length)).sort();

test("download: every start file goes into the Cache, the counts rise to the total, before any worker exists", async () => {
  const caches = fakeCaches();
  const { fetch, calls, modes } = fakeFetch();
  await (await caches.open("dofile-snapshot-1")).put(`${BASE}snapshot/heap.bin`, new Response("an older build"));
  const seen: { received: number; total: number }[] = [];

  const done = await client(fetch, caches).download({ onProgress: (p) => seen.push(p) });

  assert.deepEqual(
    done,
    { cached: true, received: 13_100, total: 13_100, build: BUILD },
    "with what mount needs of the list it has just checked",
  );
  assert.deepEqual(
    seen[0],
    { received: 0, total: 13_100 },
    "the total is the files fetched: the page's own (200) are not in it",
  );
  assert.deepEqual(seen.at(-1), { received: 13_100, total: 13_100 });
  assert.ok(seen.length > 10, "progress while the bytes arrive, not once per file");
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i].received > seen[i - 1].received && seen[i].total === 13_100);
  assert.deepEqual(calls.map((u) => u.slice(BASE.length)).sort(), [
    "pyodide/pyodide.asm.wasm",
    "snapshot/dso.json",
    "snapshot/heap.bin",
  ]);

  assert.deepEqual([...caches.all.keys()], ["dofile-snapshot-777"], "the older build's cache is dropped");

  const cache = await caches.open("dofile-snapshot-777");
  for (const [path, [data, type]] of Object.entries(FILES)) {
    const kept = await cache.match(BASE + path);
    assert.deepEqual(new Uint8Array(await kept!.arrayBuffer()), data, path);

    // a .wasm is compiled from the cached answer only with this type, whatever the host sent
    assert.equal(kept!.headers.get("Content-Type"), path.endsWith(".wasm") ? "application/wasm" : type);
  }

  assert.deepEqual(
    modes,
    ["no-cache", "no-cache", "no-cache"],
    "each file is asked for fresh, not taken from the HTTP cache of an older build",
  );
});

test("download: an entry of the build's Cache that the list does not name (the same build at an older address) is dropped; the list's own are kept and not fetched again", async () => {
  const caches = fakeCaches();
  const { fetch, calls } = fakeFetch();

  // the same build, cached when the editor was at the site's root
  const cache = await caches.open("dofile-snapshot-777");
  const old = ["https://dofile.test/snapshot/heap.bin", "https://dofile.test/pyodide/pyodide.asm.wasm"];
  for (const url of old) await cache.put(url, new Response("the same build, at the old address"));

  // from an earlier try
  await cache.put(`${BASE}snapshot/dso.json`, new Response(FILES["snapshot/dso.json"][0]));

  const done = await client(fetch, caches).download();

  assert.equal(done.cached, true);
  assert.deepEqual(await cached(caches), ["pyodide/pyodide.asm.wasm", "snapshot/dso.json", "snapshot/heap.bin"]);
  for (const url of old) assert.equal(await cache.match(url), undefined, `${url} is gone`);
  assert.ok(!calls.includes(`${BASE}snapshot/dso.json`), "a file kept from an earlier try is not fetched again");
});

test("download: with a worker live, which may be reading the Cache, nothing is dropped from it", async () => {
  const caches = fakeCaches();
  const { fetch } = fakeFetch();
  const cache = await caches.open("dofile-snapshot-777");
  await cache.put("https://dofile.test/snapshot/heap.bin", new Response("the same build, at the old address"));

  const { eng } = scripted(starts, {
    snapshotURL: `${BASE}snapshot/`,
    startFiles: { base: `${BASE}start-files.json`, ...LIST } as StartFiles & { base: string },
    fetch: fetch as typeof globalThis.fetch,
    caches: caches as unknown as CacheStorage,
  });

  await startWorker(eng);
  assert.equal((await eng.download()).cached, true);
  assert.ok(await cache.match("https://dofile.test/snapshot/heap.bin"), "kept while a worker is live");
  eng.end(live(eng), { kind: "reset", reset: "user", reason: "session reset: reset by you." });
});

test("download: the list can be a URL (start-files.json), fetched fresh, and its paths are relative to it", async () => {
  const caches = fakeCaches();
  const { fetch, calls } = fakeFetch();
  const eng = client(fetch, caches, { startFiles: `${BASE}start-files.json` });

  assert.equal((await eng.download()).cached, true);
  assert.equal(calls[0], `${BASE}start-files.json`);
  assert.deepEqual(await cached(caches), ["pyodide/pyodide.asm.wasm", "snapshot/dso.json", "snapshot/heap.bin"]);
});

test("download: abort stops the fetches and rejects; a second try keeps the finished files and fetches the rest", async () => {
  const caches = fakeCaches();
  const first = fakeFetch({ hold: "snapshot/heap.bin" });
  const eng = client(first.fetch, caches);
  const stop = new AbortController();

  const seen: number[] = [];
  const downloading = eng.download({
    signal: stop.signal,
    onProgress: (p) => {
      seen.push(p.received);
    },
  });

  // the two small files are in; the big one waits
  while ((await cached(caches)).length < 2) await sleep(5);
  stop.abort();
  await assert.rejects(downloading, { name: "AbortError" });

  assert.deepEqual(
    await cached(caches),
    ["pyodide/pyodide.asm.wasm", "snapshot/dso.json"],
    "finished files are kept, the unfinished one is not",
  );
  assert.equal(seen.at(-1), 3_000 + 100 + 1_000, "it had counted the big file's first piece");
  assert.equal(eng.worker, null, "no worker: the page goes back to having no engine");

  const second = fakeFetch();
  const again: number[] = [];
  eng.fetch = second.fetch as typeof globalThis.fetch;

  const done = await eng.download({ onProgress: (p) => again.push(p.received) });

  assert.deepEqual(second.calls, [`${BASE}snapshot/heap.bin`], "only the unfinished file is fetched, from its start");
  assert.equal(again[0], 0);
  assert.ok(again.includes(3_100), "the kept files count at once");
  assert.equal(again.at(-1), 13_100);
  assert.equal(done.cached, true);

  // already aborted: nothing is fetched
  const third = fakeFetch();
  const aborted = new AbortController();
  aborted.abort();
  caches.all.clear();
  eng.fetch = third.fetch as typeof globalThis.fetch;

  await assert.rejects(eng.download({ signal: aborted.signal }), { name: "AbortError" });
  assert.deepEqual(await cached(caches), []);
});

test("download: after a start that failed, a file missing from the Cache is fetched past the HTTP cache (reload); before one it is revalidated (no-cache)", async () => {
  const caches = fakeCaches();
  const { fetch, calls, modes } = fakeFetch();
  const eng = client(fetch, caches, {
    createWorker: () => fakeWorker((m, post) => post({ id: m.id, error: "brotli: corrupt input", name: "Error" })),
  });

  const done = await eng.download();
  assert.deepEqual(modes, ["no-cache", "no-cache", "no-cache"]);

  await assert.rejects(startWorker(eng, done.build), { type: "start-failed" });
  eng.end(live(eng), { kind: "failed", reason: "brotli: corrupt input" });

  // as the worker does
  await (await caches.open("dofile-snapshot-777")).delete(`${BASE}snapshot/heap.bin`);
  calls.length = modes.length = 0;
  await eng.download();

  assert.deepEqual(calls, [`${BASE}snapshot/heap.bin`]);
  assert.deepEqual(modes, ["reload"], "a 304 would hand back the damaged bytes");
});

test("download: a failed fetch rejects (kind failed, reason download) and stops the others", async () => {
  const caches = fakeCaches();
  const { fetch, signals } = fakeFetch({ missing: "pyodide/pyodide.asm.wasm", hold: "snapshot/heap.bin" });

  await assert.rejects(client(fetch, caches).download(), {
    kind: "failed",
    reason: "download",
    message: /pyodide\.asm\.wasm: 404/,
  });
  assert.equal(signals.get("snapshot/heap.bin")?.aborted, true, "the fetch still going is aborted");
  assert.ok(!(await cached(caches)).includes("snapshot/heap.bin"));

  // no network
  const offline = fakeFetch({ offline: "snapshot/dso.json", hold: "snapshot/heap.bin" });
  await assert.rejects(client(offline.fetch, fakeCaches()).download(), {
    kind: "failed",
    reason: "download",
    message: /fetch failed/,
  });
});

test("download: a file that is not the size the build's list says is refused and not cached", async () => {
  // a short answer with status 200 (a cut connection, an error page, a file of another build)
  const caches = fakeCaches();
  const { fetch } = fakeFetch({ short: "snapshot/dso.json" });

  await assert.rejects(client(fetch, caches).download(), {
    kind: "failed",
    reason: "download",
    message: /dso\.json: 500 bytes arrived, the build's list says 600/,
  });
  assert.ok(!(await cached(caches)).includes("snapshot/dso.json"), "the wrong bytes are not kept");

  // the next try, with the right file, finishes
  const good = fakeFetch();
  const eng = client(good.fetch, caches);
  assert.equal((await eng.download()).cached, true);
  assert.deepEqual(await cached(caches), ["pyodide/pyodide.asm.wasm", "snapshot/dso.json", "snapshot/heap.bin"]);
});

test("cached(): true only when every download file of the list's build is in its Cache; it writes nothing", async () => {
  const caches = fakeCaches();
  const { fetch } = fakeFetch();

  assert.equal(await client(fetch, caches).cached(), false, "an empty Cache Storage");
  assert.deepEqual([...caches.all.keys()], [], "no empty cache was made");

  // another build's complete cache does not count, and is not deleted
  const other = await caches.open("dofile-snapshot-1");
  for (const path of Object.keys(FILES)) await other.put(BASE + path, new Response("x"));
  assert.equal(await client(fetch, caches).cached(), false, "another build's cache");
  assert.deepEqual([...caches.all.keys()], ["dofile-snapshot-1"]);

  // partly filled (a stopped download): false; complete: true
  const mine = await caches.open("dofile-snapshot-777");
  await mine.put(`${BASE}snapshot/heap.bin`, new Response("x"));
  assert.equal(await client(fetch, caches).cached(), false, "a partial cache");
  await client(fetch, caches).download();
  assert.equal(await client(fetch, caches).cached(), true, "a complete cache");

  // the list as a URL, fetched; when it cannot be fetched (offline): false
  assert.equal(await client(fetch, caches, { startFiles: `${BASE}start-files.json` }).cached(), true);
  const offline = async () => {
    throw new TypeError("fetch failed");
  };

  assert.equal(await client(offline, caches, { startFiles: `${BASE}start-files.json` }).cached(), false, "offline");

  // no Cache API, or no snapshot start (?snapshot=0)
  assert.equal(await client(fetch, null).cached(), false, "no Cache API");
  assert.equal(await client(fetch, caches, { snapshotURL: undefined }).cached(), false, "no snapshot start");
});

test("forgetDownload(): every dofile-snapshot-* Cache is deleted, nothing else; it never rejects", async () => {
  const caches = fakeCaches();
  const { fetch } = fakeFetch();

  await client(fetch, caches).download();
  await caches.open("dofile-snapshot-1");
  await caches.open("someone-else");

  await client(fetch, caches).forgetDownload();
  assert.deepEqual([...caches.all.keys()], ["someone-else"]);
  assert.equal(await client(fetch, caches).cached(), false);

  await client(fetch, null).forgetDownload(); // no Cache API: nothing to do

  const broken = {
    ...caches,
    keys: async () => {
      throw new DOMException("damaged", "UnknownError");
    },
  };

  const warn = console.warn;
  console.warn = () => {};
  try {
    await client(fetch, broken).forgetDownload();
  } finally {
    console.warn = warn;
  }
});

test("download: a list from another build than the page says so before anything is fetched", async () => {
  const caches = fakeCaches();
  const { fetch, calls } = fakeFetch();
  const eng = client(fetch, caches, {
    buildId: "the page's build",
    startFiles: { base: `${BASE}start-files.json`, ...LIST, buildId: "a newer build" },
  });

  await assert.rejects(eng.download(), {
    kind: "updated",
    message: /^dofile was updated: reload the page \(.*npm run snapshot/,
  });
  assert.deepEqual(calls, []);
  assert.deepEqual(await cached(caches), []);

  // the same build: fine
  const same = client(fetch, caches, {
    buildId: "w",
    startFiles: { base: `${BASE}start-files.json`, ...LIST, buildId: "w" },
  });
  assert.equal((await same.download()).cached, true);
});

// The id is scripts/build-id.ts's: the page's from the stamp and the files it is built from, the list's from the stamp
// and the snapshot's record (vite.config.ts). Here both come from the real function.
test('checkBuild: a list of another stamp, extra wheel, Pyodide version or dofile wheel is "updated"; the same stamp and inputs pass', () => {
  const inputs: { wheelHash: string; extraWheels: Record<string, string>; pyodide: string } = {
    wheelHash: "a".repeat(64),
    extraWheels: { "pyreadstat.whl": "b".repeat(64), "other.whl": "d".repeat(64) },
    pyodide: "314.0.7",
  };

  const page = client(fakeFetch().fetch, fakeCaches(), { buildId: buildId("stamp 1", inputs) });
  const list = (stamp: string, record: typeof inputs) =>
    ({ ...LIST, buildId: buildId(stamp, record) }) as unknown as StartFiles;

  // equal inputs, the extra wheels in another order (as a manifest read back may have them): the same id
  page.checkBuild(
    list("stamp 1", { ...inputs, extraWheels: { "other.whl": "d".repeat(64), "pyreadstat.whl": "b".repeat(64) } }),
  );

  const others: [string, StartFiles][] = [
    ["another stamp (another build run, or a restarted dev server)", list("stamp 2", inputs)],
    [
      "another extra wheel",
      list("stamp 1", { ...inputs, extraWheels: { ...inputs.extraWheels, "pyreadstat.whl": "c".repeat(64) } }),
    ],
    ["one extra wheel fewer", list("stamp 1", { ...inputs, extraWheels: { "pyreadstat.whl": "b".repeat(64) } })],
    ["another Pyodide version", list("stamp 1", { ...inputs, pyodide: "314.0.8" })],
    ["another dofile wheel", list("stamp 1", { ...inputs, wheelHash: "e".repeat(64) })],
  ];

  for (const [what, other] of others) {
    assert.throws(
      () => page.checkBuild(other),
      {
        kind: "updated",
        message:
          /^dofile was updated: reload the page \(the site's start files are of the build [0-9a-f]{12}, this page of [0-9a-f]{12}; in development: `npm run snapshot`.*restart the dev server\)$/,
      },
      what,
    );
  }
});

test("download: with nowhere to keep the files it resolves with the reason; a build with no snapshot rejects", async () => {
  const { fetch, calls } = fakeFetch();

  assert.deepEqual(await client(fetch, undefined).download(), {
    cached: false,
    why: "there is no Cache API here (not a secure context?)",
    build: BUILD,
  });

  const refused = await client(fetch, fakeCaches({ refuse: true })).download();
  assert.equal(refused.cached, false);
  assert.match((refused as { why: string }).why, /QuotaExceededError/);
  assert.deepEqual(
    refused.build,
    BUILD,
    "the list was checked all the same: the start that follows needs no second fetch",
  );

  calls.length = 0;
  assert.deepEqual(
    await client(fetch, fakeCaches(), { snapshotURL: undefined }).download(),
    { cached: false, why: "the normal start loads from the CDN", build: null },
    "the normal start (?snapshot=0) has nothing to download here, and no list",
  );
  assert.deepEqual(calls, []);

  await assert.rejects(
    client(fetch, fakeCaches(), { startFiles: { ...LIST, built: null } as unknown as StartFiles }).download(),
    /no snapshot in this build: run `npm run snapshot`/,
  );
});

// ---- messages ----

/** What a worker's start said, for a test that reads it. */
type Said = Answer<"start-worker">[];

test("a {id, log} message goes to the run's onLog and never settles the call; the result does", async () => {
  let finish!: () => void;

  const eng = new EngineClient({
    wheel: "dofile.whl",
    createWorker: () =>
      fakeWorker((m, post) => {
        if (starts(m, post)) return;
        if (m.op === "run") {
          post({ id: m.id, log: ". display 1\n" });
          post({ id: m.id, log: "" });
          post({ id: m.id, log: "1\n" });
          finish = () => {
            post({ id: m.id, log: "late\n" });
            post({ id: m.id, result: { rc: 0, log: ". display 1\n1\nlate\n" } });
          };

          if (m.args.code === "quick") finish();
        } else if (m.op === "describe") {
          // a chunk for a call with no onLog is dropped, and settles nothing
          post({ id: m.id, log: "not a run" });
          setTimeout(() => post({ id: m.id, result: { nobs: 3 } }), 5);
        }
      }),
  });

  await startWorker(eng);

  assert.deepEqual(
    [eng.about, eng.startup, eng.storeError],
    [{ dofile: "test" }, { mode: "normal" }, null],
    "the facts of the start",
  );

  const chunks: string[] = [];
  let settled = false;
  const running = runOn(eng, "display 1", { onLog: (c) => chunks.push(c), fresh_locals: true, plot_theme: "dark" });
  void running.then(() => {
    settled = true;
  });

  await sleep(20);
  assert.deepEqual(chunks, [". display 1\n", "", "1\n"]);
  assert.equal(settled, false, "three log messages with the call's id, and the call is still pending");

  finish();
  assert.deepEqual(await running, { rc: 0, log: ". display 1\n1\nlate\n" });
  assert.deepEqual(chunks, [". display 1\n", "", "1\n", "late\n"]);
  assert.deepEqual(await eng.query("describe"), { nobs: 3 });
  assert.deepEqual(await runOn(eng, "quick"), { rc: 0, log: ". display 1\n1\nlate\n" });
});

test("run sends its options; what an ended worker still says settles no call of the next worker, and its stage goes to its own reply", async () => {
  const sent: Message[] = [];
  const workers: FakePort[] = [];

  const eng = new EngineClient({
    wheel: "dofile.whl",
    createWorker: () => {
      const w = fakeWorker((m, post) => {
        sent.push(m);
        starts(m, post);
      });
      workers.push(w);
      return w;
    },
  });

  const first: Said = [];
  const second: Said = [];

  await startWorker(eng, null, first);
  const running = runOn(eng, "while 1 {\n}", { fresh_locals: true, plot_theme: "dark" });
  await sleep(10);
  assert.deepEqual(sent.at(-1)!.args, { code: "while 1 {\n}", fresh_locals: true, plot_theme: "dark" });

  eng.end(1, { kind: "reset", reset: "break", reason: "the code did not stop" });
  await assert.rejects(running, { kind: "reset", reset: "break", message: "the code did not stop" });
  assert.equal(workers[0].terminated, true);

  await startWorker(eng, null, second);
  assert.equal(workers.length, 2);

  // the new worker's run has the next id; the old worker answers it, and names a stage
  const next = runOn(eng, "display 1");
  let settled = false;
  next.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );

  workers[0].onmessage!({ data: { id: eng.lastId, result: "from the old worker" } });
  workers[0].onmessage!({ data: { stage: "engine" } });
  await sleep(10);

  assert.equal(settled, false, "the old worker's answer is not taken for the new worker's call");
  assert.deepEqual(
    first.at(-1),
    { type: "stage", stage: "engine" },
    "said through the first worker's reply: its ticket is out of date, and the machine drops it",
  );
  assert.deepEqual(second, [{ type: "started" }]);

  workers[1].onmessage!({ data: { id: eng.lastId, result: { rc: 0 } } });
  assert.deepEqual(await next, { rc: 0 });
});

// ---- starts that fail, kinds of error ----

const fakeStore = () => ({
  sync: undefined as FileStore["sync"] | undefined,
  attach(sync: FileStore["sync"]) {
    this.sync = sync;
  },
});
// a client whose workers answer as `script` says; `workers` collects them
function scripted(
  script: (message: Message, post: Post, port: FakePort, index: number) => unknown,
  more: Partial<ClientOptions> = {},
) {
  const workers: FakePort[] = [];

  const eng = new EngineClient({
    wheel: "dofile.whl",
    createWorker: () => {
      const w = fakeWorker((m, post, port) => script(m, post, port, workers.indexOf(port)));
      workers.push(w);
      return w;
    },
    ...more,
  });
  return { eng, workers };
}

test("a start that fails at mount or boot says start-failed with the reason; the worker is ended by end(), which detaches the store and fails the calls made meanwhile", async () => {
  for (const [op, name, message, reason, type] of [
    ["mount", "DownloadError", "https://dofile.test/pyodide/pyodide.asm.wasm: 503", "download"],
    ["mount", "RangeError", "WebAssembly.Memory(): could not allocate memory", "memory"],
    // a PythonError is memory by the Python exception's class (the worker's `type`), never by its message
    ["boot", "PythonError", "Traceback ...", "memory", "MemoryError"],
    ["boot", "PythonError", "MemoryError", "unknown", "RuntimeError"],
    ["boot", "PythonError", "ModuleNotFoundError: No module named 'dofile'", "unknown", "ModuleNotFoundError"],
    ["mount", "Error", "out of memory", "unknown"],
    [
      "mount",
      "SomeOtherError",
      "the snapshot was built from a different build of dofile.whl than this page has",
      "unknown",
    ],
  ]) {
    const store = fakeStore();

    const { eng, workers } = scripted(
      (m, post) => {
        if (m.op === op) post({ id: m.id, error: message, name, type });
        else starts(m, post);
      },
      { store },
    );

    const starting = startWorker(eng);
    const files = eng.query("files"); // a call made while it starts: never answered by this worker
    await assert.rejects(starting, { type: "start-failed", reason, detail: message });

    assert.equal(workers.length, 1, "no second try by itself");
    assert.deepEqual(
      [workers[0].terminated, eng.worker, typeof store.sync],
      [false, workers[0], "function"],
      "the transport ends nothing by itself",
    );

    eng.end(1, { kind: "failed", reason: message }); // the machine's FAIL
    await assert.rejects(files, { kind: "failed", message });
    assert.equal(workers[0].terminated, true, "the worker that could not start is ended");
    assert.equal(eng.worker, null);
    assert.equal(store.sync, null, "the store no longer tells it of the page's changes");
    await assert.rejects(eng.query("files"), { kind: "no-engine" });
  }
});

test("no WebAssembly: start-failed with reason no-wasm, and no worker is made", async () => {
  const { eng, workers } = scripted(starts, { wasm: null });
  await assert.rejects(startWorker(eng), { type: "start-failed", reason: "no-wasm" });
  assert.equal(workers.length, 0);
  assert.equal(eng.worker, null);

  // the machine's FAIL ends a worker that never was: nothing to do
  eng.end(1, { kind: "failed", reason: "no WebAssembly" });
});

test("start() with a worker still live throws; end() of another worker than the live one throws; after end() the next start works", async () => {
  const store = fakeStore();
  const { eng, workers } = scripted(
    (m, post, _port, index) => {
      if (index === 1) starts(m, post);
    },
    { store },
  ); // the first worker never answers

  const said: Said = [];
  eng.start(1, null, (a) => said.push(a));
  await sleep(5);

  assert.throws(() => eng.start(2, null, (a) => said.push(a)), /start\(2\): worker 1 is still live/);
  assert.equal(workers.length, 1, "no second worker was made");
  assert.throws(() => eng.end(2, { kind: "stopped", reason: "x" }), /end\(2\): the live worker is 1/);
  assert.equal(workers[0].terminated, false);

  eng.end(1, { kind: "stopped", reason: "another tab took over" });
  eng.end(1, { kind: "stopped", reason: "again" }); // no live worker: nothing to do
  assert.deepEqual(said, [], "a start that was ended says nothing");

  await new Promise<void>((resolve, reject) =>
    eng.start(2, null, (a) => (a.type === "started" ? resolve() : reject(a))),
  );
  assert.deepEqual(
    workers.map((w) => w.terminated),
    [true, false],
  );
  assert.equal(typeof store.sync, "function", "the store tells the new worker");
});

test("error kinds: an op's error keeps the worker's name; end() fails the pending calls with the ending's kind, the run too", async () => {
  const { eng, workers } = scripted((m, post) => {
    if (starts(m, post)) return;
    if (m.op === "matrix") post({ id: m.id, error: "file system error ENOENT", name: "ErrnoError" });
  });

  await startWorker(eng);
  await assert.rejects(eng.query("matrix", { name: "e(b)", runId: 1 }), {
    kind: "op",
    name: "ErrnoError",
    message: "file system error ENOENT",
  });

  const endings = [
    [
      { kind: "reset", reset: "user", reason: "session reset: reset by you." },
      { kind: "reset", reset: "user", message: "session reset: reset by you." },
    ],
    [
      { kind: "reset", reset: "crash", reason: "session reset: the engine crashed." },
      { kind: "reset", reset: "crash" },
    ],
    [
      { kind: "stopped", reason: "session reset: another tab took over." },
      { kind: "stopped", message: "session reset: another tab took over." },
    ],
    [{ kind: "failed-twice", reason: "the engine's worker failed twice" }, { kind: "failed-twice" }],
  ] as const;

  for (const [ending, error] of endings) {
    const running = runOn(eng, "while 1 {\n}");
    const waiting = eng.query("describe");
    eng.end(live(eng), ending);

    // the machine has cut the run already: its performer says nothing
    await assert.rejects(running, error, `${ending.kind}: the run`);
    await assert.rejects(waiting, error, `${ending.kind}: a query`);
    assert.equal(eng.worker, null);
    await assert.rejects(runOn(eng, "display 1"), { kind: "no-engine" }, "run() with no live worker");
    await assert.rejects(eng.query("describe"), { kind: "no-engine" });
    await startWorker(eng);
  }

  assert.equal(workers.length, endings.length + 1, "one worker for each start, and none the transport made by itself");
  await assert.rejects(
    eng.run(live(eng) - 1, { code: "display 1" }, () => {}),
    { kind: "no-engine" },
    "run() for a worker that is not the live one",
  );
});

test("a worker's error is said as `crashed`, with the reason; the transport neither ends the worker nor makes another", async () => {
  let made = 0;
  const failing = () => {
    made++;
    const port = {
      onmessage: null as null | ((e: { data: unknown }) => void),
      onerror: null,
      terminated: false,
      terminate() {
        port.terminated = true;
      },
      postMessage() {
        const uncaught = { message: "Out of memory", name: "RangeError" };
        setTimeout(() => port.onmessage?.({ data: { uncaught } }), 5);
      },
    };
    return port as unknown as Worker;
  };

  const eng = new EngineClient({ wheel: "dofile.whl", createWorker: failing });
  await assert.rejects(startWorker(eng), {
    type: "crashed",
    cause: "error",
    reason: "memory",
    detail: "RangeError: Out of memory",
  });

  assert.equal(made, 1, "no restart: that is the machine's to say (RESET, then TWICE)");
  assert.notEqual(eng.worker, null, "and it is not ended until the machine says so");

  // what a browser gives the page when the worker did not say it itself: no name, `error` null, and the text decides
  // nothing
  const { eng: quiet, workers: quietWorkers } = scripted(starts);
  const quietSaid: Said = [];
  await startWorker(quiet, null, quietSaid);
  quietWorkers[0].onerror!({ message: "Uncaught RangeError: Out of memory", error: null });
  assert.deepEqual(quietSaid.at(-1), {
    type: "crashed",
    cause: "error",
    reason: "unknown",
    detail: "Uncaught RangeError: Out of memory",
  });

  // a crash of a worker that is up, with another error
  const { eng: other, workers } = scripted(starts);
  const said: Said = [];
  await startWorker(other, null, said);
  workers[0].onmessage!({ data: { uncaught: { message: "the script stopped", name: "Error" } } });
  assert.deepEqual(said.at(-1), {
    type: "crashed",
    cause: "error",
    reason: "unknown",
    detail: "Error: the script stopped",
  });

  workers[0].onmessage!({ data: { uncaught: { message: "", name: "RangeError" } } });
  assert.deepEqual(said.at(-1), { type: "crashed", cause: "error", reason: "memory", detail: "RangeError" });

  // a script that did not load: a plain Event, with no message
  workers[0].onerror!(new Event("error"));
  assert.deepEqual(said.at(-1), {
    type: "crashed",
    cause: "error",
    reason: "unknown",
    detail: "the engine's worker did not load",
  });
});

test("interrupt(ticket) puts SIGINT into the buffer the live worker was given at boot; another number, or no worker, does nothing", async () => {
  let buffer!: Int32Array;
  const { eng } = scripted((m, post) => {
    if (m.op === "boot") buffer = m.args.interruptBuffer;
    starts(m, post);
  });

  eng.interrupt(1); // no worker yet
  await startWorker(eng);
  assert.equal(buffer[0], 0);

  eng.interrupt(2);
  assert.equal(buffer[0], 0, "not the live worker's number");
  eng.interrupt(1);
  assert.equal(Atomics.load(buffer, 0), 2, "SIGINT");

  eng.end(1, { kind: "stopped", reason: "x" });
  buffer[0] = 0;
  eng.interrupt(1);
  assert.equal(buffer[0], 0, "the worker was ended");
});

test("run() clears the buffer as it posts the run: a Break from before belongs to the run before; one after it is this run's, however long the run waits in the worker's queue", async () => {
  let buffer!: Int32Array;
  const { eng } = scripted((m, post) => {
    if (m.op === "boot") buffer = m.args.interruptBuffer;
    starts(m, post);
  });

  await startWorker(eng);

  eng.interrupt(1); // pressed while the run before was ending
  const running = eng.run(1, { code: "display 1" }, () => {});
  assert.equal(Atomics.load(buffer, 0), 0, "cleared when the run was posted");

  eng.interrupt(1);
  assert.equal(Atomics.load(buffer, 0), 2, "nothing on the page clears it again before the worker takes the run");
  eng.end(1, { kind: "stopped", reason: "x" });
  await assert.rejects(running);
});

test("Break: a SIGINT the worker's Pyodide wrote 0 over (its read and its clear are two steps) is written again while the run is on, and not once it has answered", async () => {
  let buffer!: Int32Array;
  let answer!: () => void;

  const { eng } = scripted((m, post) => {
    if (m.op === "boot") buffer = m.args.interruptBuffer;
    if (m.op === "run") answer = () => post({ id: m.id, result: { rc: 1 } });
    starts(m, post);
  });

  await startWorker(eng);
  const running = eng.run(1, { code: "while 1 {\n}" }, () => {});
  await sleep(10);
  eng.interrupt(1);

  // lost: Pyodide read 0 just before the store and cleared just after it
  Atomics.store(buffer, 0, 0);
  await sleep(250);
  assert.equal(Atomics.load(buffer, 0), 2, "written again");

  answer();
  await running;
  Atomics.store(buffer, 0, 0); // taken
  await sleep(250);
  assert.equal(Atomics.load(buffer, 0), 0, "nothing written once the run answered");
});

test("Break: a repeat for a run that has ended does not reach the next run", async () => {
  let buffer!: Int32Array;
  let answer!: () => void;
  const { eng } = scripted((m, post) => {
    if (m.op === "boot") buffer = m.args.interruptBuffer;
    if (m.op === "run") answer = () => post({ id: m.id, result: { rc: 0 } });
    starts(m, post);
  });

  await startWorker(eng);
  const first = eng.run(1, { code: "display 1" }, () => {});
  await sleep(10);
  eng.interrupt(1); // the run ends on its own before Python reads it
  answer();
  await first;

  void eng.run(1, { code: "display 2" }, () => {}).catch(() => {});
  assert.equal(Atomics.load(buffer, 0), 0, "cleared as the next run is posted");
  await sleep(250);
  assert.equal(Atomics.load(buffer, 0), 0, "and no repeat writes it again");
  eng.end(1, { kind: "stopped", reason: "x" });
});

test("the store's sync posts `sync`, with nothing in it, to the live worker; a sync that fails is `crashed`, cause folder, and one that end() cuts says nothing; a closed database is `crashed`, cause storage", async () => {
  const store = {
    sync: null as FileStore["sync"],
    onClosed: null as null | (() => void),
    attach(sync: FileStore["sync"], o: { onClosed?: null | (() => void) } = {}) {
      store.sync = sync;
      store.onClosed = o.onClosed ?? null;
    },
  };

  const syncs: Message[] = [];

  const { eng } = scripted(
    (m, post) => {
      if (starts(m, post)) return;
      if (m.op === "sync") {
        syncs.push(m);
        if (syncs.length === 1) post({ id: m.id, error: "file system error ENOTDIR", name: "ErrnoError" });
      }
    },
    { store },
  );

  const said: Said = [];
  await startWorker(eng, null, said);

  const warn = console.warn;
  const warned: unknown[] = [];
  console.warn = (...a: unknown[]) => {
    warned.push(a.join(" "));
  };

  try {
    store.sync!(); // the worker answers it with an error: /work may be out of step with the store
    await sleep(20);
    assert.deepEqual(
      syncs.map((m) => [m.op, m.args]),
      [["sync", undefined]],
      "one op, with no arguments",
    );

    assert.deepEqual(said.at(-1), {
      type: "crashed",
      cause: "folder",
      reason: "unknown",
      detail: "file system error ENOTDIR",
    });
    assert.deepEqual(warned, []);

    store.onClosed!(); // the browser closed the database under the page
    assert.deepEqual(said.at(-1), {
      type: "crashed",
      cause: "storage",
      reason: "unknown",
      detail: "the browser closed the file storage",
    });

    store.sync!(); // never answered: cut by the end
    await sleep(5);
    eng.end(1, { kind: "reset", reset: "crash", reason: "x" });
    await sleep(10);

    assert.equal(syncs.length, 2);
    assert.equal(said.at(-1)!.type, "crashed");
    assert.equal(said.filter((a) => a.type === "crashed").length, 2, "a sync cut by end() says nothing");
    assert.deepEqual(warned, []);
  } finally {
    console.warn = warn;
  }

  assert.deepEqual(
    [store.sync, store.onClosed],
    [null, null],
    "detached: with no worker a closed database says nothing",
  );
});

// ---- every failure has a kind ----

test("a run whose op fails in the worker rejects with kind op; the worker stays and the next run works", async () => {
  const { eng, workers } = scripted((m, post) => {
    if (starts(m, post)) return;
    if (m.op === "run")
      post(
        m.args.code === "bad"
          ? { id: m.id, error: "MemoryError", name: "PythonError" }
          : { id: m.id, result: { rc: 0, log: "ok" } },
      );
  });
  await startWorker(eng);

  // the performer then says run-failed
  await assert.rejects(runOn(eng, "bad"), { kind: "op", name: "PythonError", message: "MemoryError" });
  assert.equal(eng.worker, workers[0], "the worker is the same");
  assert.deepEqual(await runOn(eng, "good"), { rc: 0, log: "ok" });
});

test("download: no network for the list, an HTML page for the list, a Cache that breaks: each has a kind", async () => {
  const offline = client(
    async () => {
      throw new TypeError("Failed to fetch");
    },
    fakeCaches(),
    { startFiles: `${BASE}start-files.json` },
  );

  await assert.rejects(offline.download(), { kind: "failed", reason: "download", message: /Failed to fetch/ });

  const html = client(
    async () => new Response("<!doctype html><title>dofile</title>", { headers: { "Content-Type": "text/html" } }),
    fakeCaches(),
    { startFiles: `${BASE}start-files.json` },
  );

  await assert.rejects(html.download(), { kind: "failed", reason: "download" });

  const broken = {
    keys: async () => [],
    delete: async () => true,
    open: async () => {
      throw new Error("the cache is broken");
    },
  };
  await assert.rejects(client(fakeFetch().fetch, broken).download(), {
    kind: "failed",
    reason: "unknown",
    message: "the cache is broken",
  });
});

test("download: an abort with a reason of the caller's own still rejects as an AbortError", async () => {
  for (const reason of ["the user stopped it", new Error("stop"), undefined]) {
    const caches = fakeCaches();
    const { fetch } = fakeFetch({ hold: "snapshot/heap.bin" });
    const stop = new AbortController();

    const downloading = client(fetch, caches).download({ signal: stop.signal });
    while ((await cached(caches)).length < 2) await sleep(5);
    reason === undefined ? stop.abort() : stop.abort(reason);
    await assert.rejects(downloading, (e: any) => e?.name === "AbortError" && !e.kind, String(reason));

    // aborted before it starts
    const early = new AbortController();
    early.abort(reason);
    await assert.rejects(
      client(fakeFetch().fetch, fakeCaches(), { startFiles: `${BASE}start-files.json` }).download({
        signal: early.signal,
      }),
      (e: any) => e?.name === "AbortError" && !e.kind,
      `early: ${reason}`,
    );
  }
});

// ---- the snapshot start: the build's time (`built`) and its two big files from the list, in mount's arguments ----

// A fetch that answers only the list, with `buildId` (or fails as offline); `calls`: what was asked.
function listFetch({ buildId = "w", offline = false }: { buildId?: string; offline?: boolean } = {}) {
  const calls: [string, RequestCache | undefined][] = [];
  const fetch = async (url: string, init: RequestInit = {}) => {
    calls.push([url, init.cache]);
    if (offline) throw new TypeError("Failed to fetch");
    return url === `${BASE}start-files.json`
      ? Response.json({ ...LIST, buildId })
      : new Response("no", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}
const snapshotClient = (fetch: typeof globalThis.fetch) =>
  scripted(
    (m, post) => {
      starts(m, post);
    },
    {
      snapshotURL: `${BASE}snapshot/`,
      startFiles: `${BASE}start-files.json`,
      buildId: "w",
      fetch,
      store: fakeStore(),
      indexURL: "https://cdn.test/",
    },
  );

test("build(): the list, fetched fresh, gives what mount needs; start() puts it in mount's arguments and fetches nothing, no manifest", async () => {
  const { fetch, calls } = listFetch();
  const sent: Message[] = [];
  const { eng, workers } = scripted(
    (m, post) => {
      sent.push(m);
      starts(m, post);
    },
    {
      snapshotURL: `${BASE}snapshot/`,
      startFiles: `${BASE}start-files.json`,
      buildId: "w",
      fetch,
      indexURL: "https://cdn.test/",
      brotli: "wasm",
      memcap: 900,
    },
  );

  const build = await eng.build();
  assert.deepEqual(build, BUILD);
  assert.deepEqual(
    calls,
    [[`${BASE}start-files.json`, "no-cache"]],
    "the page fetches the list, fresh, and nothing else",
  );
  assert.equal(workers.length, 0, "build() makes no worker");

  await startWorker(eng, build);
  assert.equal(workers.length, 1);
  assert.deepEqual(sent.find((m) => m.op === "mount")!.args, {
    indexURL: "https://cdn.test/",
    brotli: "wasm",
    memcap: 900,
    snapshot: `${BASE}snapshot/`,
    built: 777,
    files: LIST.snapshot,
  });
  assert.equal(calls.length, 1, "start() fetches nothing: the list came in as `build`");

  // ?snapshot=0: no list, no snapshot arguments
  const other = listFetch();
  const normal = scripted(
    (m, post) => {
      sent.push(m);
      starts(m, post);
    },
    { fetch: other.fetch, indexURL: "https://cdn.test/" },
  );

  assert.equal(await normal.eng.build(), null);
  assert.deepEqual(other.calls, [], "the normal start has no list");
  await startWorker(normal.eng, null);
  assert.deepEqual(sent.filter((m) => m.op === "mount").at(-1)!.args, {
    indexURL: "https://cdn.test/",
    brotli: undefined,
    memcap: undefined,
  });
});

test("build(): a list of another build rejects with kind updated; one that does not arrive with kind failed, reason download; a build with no snapshot, reason unknown", async () => {
  const { eng, workers } = snapshotClient(listFetch({ buildId: "a newer build" }).fetch);
  await assert.rejects(eng.build(), { kind: "updated", message: /^dofile was updated: reload the page/ });

  const offline = snapshotClient(listFetch({ offline: true }).fetch);
  await assert.rejects(offline.eng.build(), { kind: "failed", reason: "download" });

  // a snapshot start with no list
  const none = scripted(starts, { snapshotURL: `${BASE}snapshot/`, fetch: listFetch().fetch });
  await assert.rejects(none.eng.build(), { kind: "failed", reason: "unknown", message: /no snapshot in this build/ });

  // a list of another build that also lacks the snapshot is "updated": the comparison comes first
  const both = scripted(starts, {
    snapshotURL: `${BASE}snapshot/`,
    buildId: "w",
    startFiles: { ...LIST, buildId: "newer", snapshot: undefined } as unknown as StartFiles,
  });
  await assert.rejects(both.eng.build(), { kind: "updated" });

  assert.deepEqual(
    [workers.length, offline.workers.length, none.workers.length, both.workers.length],
    [0, 0, 0, 0],
    "no worker is made",
  );
});

test("start: a worker that cannot be made is start-failed, reason unknown; the store is not attached", async () => {
  const store = fakeStore();

  const eng = new EngineClient({
    wheel: "dofile.whl",
    store,
    createWorker: () => {
      throw new SyntaxError("the worker script is broken");
    },
  });

  await assert.rejects(startWorker(eng), {
    type: "start-failed",
    reason: "unknown",
    detail: "the worker script is broken",
  });
  assert.equal(eng.worker, null);
  assert.equal(store.sync, undefined);
});

// The live worker's record keeps what end() said (`ended`). It is for the moment a step's answer and end() come in the
// same tick: the step is settled already, so end() finds nothing pending to reject, and the start's next line runs
// after end() returned.
test("a start whose step is answered in the same tick as end(): nothing more is posted or said, the facts stay, and the store is not attached to the dead worker", async () => {
  for (const heldOp of ["mount", "startup"] as const) {
    const store = fakeStore();
    const sent: Message[] = [];
    const held: Message[] = [];
    const said: Said = [];

    const { eng, workers } = scripted(
      (m) => {
        sent.push(m);
        if (m.op === heldOp) held.push(m);
        else if (m.op === "mount") workers[0].onmessage!({ data: { id: m.id, result: undefined } });
        else if (m.op === "boot") workers[0].onmessage!({ data: { id: m.id, result: { dofile: "test" } } });
      },
      { store },
    );

    eng.start(1, null, (a) => said.push(a));
    while (!held.length) await sleep(1);

    // the worker's answer and the machine's end-worker, one after the other with nothing between
    workers[0].onmessage!({
      data: {
        id: held[0].id,
        result:
          heldOp === "startup"
            ? { mode: "normal", storeError: { name: "Error", message: "no storage", cause: "open" } }
            : undefined,
      },
    });

    eng.end(1, { kind: "stopped", reason: "another tab took over" });
    await sleep(20);

    assert.deepEqual(said, [], `${heldOp}: not started, and not start-failed`);
    assert.deepEqual(
      sent.map((m) => m.op),
      heldOp === "mount" ? ["mount"] : ["mount", "boot", "startup"],
      `${heldOp}: nothing was posted to the worker after it was ended`,
    );
    assert.deepEqual(
      [eng.about, eng.startup, eng.storeError],
      [null, null, null],
      `${heldOp}: the facts are a live worker's`,
    );
    assert.equal(store.sync, null, `${heldOp}: the store is not attached again`);
    assert.deepEqual([eng.worker, workers[0].terminated], [null, true]);
  }
});

test("a start that is ended while it waits for `startup` says nothing more, and does not write over the next start's facts", async () => {
  const { eng } = scripted((m, post, _port, index) => {
    if (m.op === "mount") post({ id: m.id, result: undefined });
    else if (m.op === "boot") post({ id: m.id, result: { dofile: `worker ${index}` } });
    // the first never answers
    else if (m.op === "startup" && index > 0) post({ id: m.id, result: { mode: "normal", worker: index } });
  });

  const first: Said = [];
  eng.start(1, null, (a) => first.push(a));
  await sleep(20); // mount and boot are answered; startup waits
  assert.equal(eng.about, null, "the facts are written when the start is complete");
  eng.end(1, { kind: "reset", reset: "user", reason: "reset by you" });

  await new Promise<void>((resolve, reject) =>
    eng.start(2, null, (a) => (a.type === "started" ? resolve() : reject(a))),
  );
  await sleep(10);

  assert.deepEqual(first, [], "the first start said nothing: not started, and not start-failed");
  assert.deepEqual(eng.startup, { mode: "normal", worker: 1 });
  assert.equal(eng.about!.dofile, "worker 1");
});

test("the facts are the live worker's: a reset leaves none, and a second start shows none of the first start's until its own is complete", async () => {
  let answer: (() => void) | null = null;
  const { eng } = scripted((m, post, _port, index) => {
    if (m.op === "mount") post({ id: m.id, result: undefined });
    else if (m.op === "boot") post({ id: m.id, result: { dofile: `worker ${index}` } });
    else if (m.op === "startup") {
      const said = () => post({ id: m.id, result: { mode: "normal", worker: index } });
      if (index === 0) said();
      else answer = said; // the second waits until the test says
    }
  });

  await new Promise<void>((resolve, reject) =>
    eng.start(1, null, (a) => (a.type === "started" ? resolve() : reject(a))),
  );
  assert.deepEqual(
    [eng.about, eng.startup, eng.storeError],
    [{ dofile: "worker 0" }, { mode: "normal", worker: 0 }, null],
  );

  eng.end(1, { kind: "reset", reset: "user", reason: "reset by you" });
  assert.deepEqual([eng.about, eng.startup, eng.storeError], [null, null, null], "after a reset: no worker, no facts");

  const second: Said = [];
  eng.start(2, null, (a) => second.push(a));
  while (!answer) await sleep(1);
  assert.deepEqual([eng.about, eng.startup], [null, null], "the second start, not complete: none of the first's");

  (answer as () => void)();
  await sleep(10);
  assert.deepEqual(second, [{ type: "started" }]);
  assert.deepEqual([eng.about, eng.startup], [{ dofile: "worker 1" }, { mode: "normal", worker: 1 }]);
});

// ---- a lazy snapshot's graphics part, with a shared buffer: the page fetches it and the worker reads it there ----

const PART = { name: "graphics.bin", raw: 9_000, size: 2_000 };
const LAZY = {
  ...LIST,
  download: LIST.download + PART.size,
  snapshot: { ...LIST.snapshot, graphics: PART },
};
const PART_URL = `${BASE}snapshot/${PART.name}`;
// The graphics part's fetches answer in turn as `answers` says (a copy's seed, or "offline"), each held until the test
// lets it go (release()); every other file is fakeFetch's. `modes`: the cache mode of each fetch of the part.
function partFetch(answers: (number | "offline")[]) {
  const files = fakeFetch();
  const modes: (RequestCache | undefined)[] = [];
  const gates: (() => void)[] = [];

  const fetch = async (url: string, init: RequestInit = {}) => {
    if (url !== PART_URL) return files.fetch(url, init);
    modes.push(init.cache);
    const answer = answers.shift();
    await new Promise<void>((resolve) => gates.push(resolve));
    if (answer === undefined || answer === "offline") throw new TypeError("fetch failed");
    return new Response(content(PART.size, answer));
  };

  const release = async () => {
    await until(() => gates.length > 0, "a fetch of the part");
    gates.shift()!();
  };
  return { fetch, modes, release };
}
const until = (ok: () => boolean, what: string) => waitUntil(ok, `waited for ${what}`, { tries: 400 });
// a page with a lazy build and a worker that answers its start and the op `graphics` (counted), and hands over the
// shared buffer it was booted with
function lazyPage(fetch: Fetch, caches: ReturnType<typeof fakeCaches>) {
  const told: number[] = [];
  const got: { sab: SharedArrayBuffer | null; port: FakePort | null } = { sab: null, port: null };

  const eng = client(fetch, caches, {
    startFiles: { base: `${BASE}start-files.json`, ...LAZY } as StartFiles & { base: string },
    createWorker: () => {
      const w = fakeWorker((m, post) => {
        if (m.op === "boot") got.sab = m.args.graphics?.sab ?? null;
        if (m.op === "graphics") {
          told.push(m.id);
          return post({ id: m.id, result: undefined });
        }

        starts(m, post);
      });
      got.port = w;
      return w;
    },
  });

  const states: string[] = [];
  const seen: GraphicsProgress[] = [];
  eng.onGraphics((p) => {
    states.push(p.state);
    seen.push(p);
  });

  const header = () => [...new Int32Array(got.sab!, 0, 3)]; // [state, bytes, tries]

  // the worker's again or damaged, about the region's copy unless another is named
  const say = (graphics: string, copy = header()[2]) => got.port!.onmessage!({ data: { graphics, copy } });
  return { eng, got, told, states, seen, header, say };
}
const partBytes = (sab: SharedArrayBuffer) => new Uint8Array(sab, PART_HEADER, PART.size).slice();

test("graphics part: the shared buffer is pending while the part is fetched, then landed with its bytes, and kept in the Cache; the worker is told", async () => {
  const caches = fakeCaches();
  const f = partFetch([1]);
  const page = lazyPage(f.fetch, caches);

  const done = await page.eng.download();
  assert.equal(done.cached, true);
  await startWorker(page.eng, done.build);

  assert.ok(page.got.sab, "the worker was booted with the shared buffer");
  assert.deepEqual(page.header(), [0, 0, 0], "pending");
  assert.equal(await page.eng.cached(), true, "the part follows the start: it is not waited for");

  await f.release();
  await until(() => page.states.at(-1) === "landed", "landed");
  assert.deepEqual(page.header(), [1, PART.size, 0], "landed, its byte count, the first try");
  assert.deepEqual(partBytes(page.got.sab!), content(PART.size, 1));
  assert.deepEqual(f.modes, ["no-cache"]);

  assert.ok((await cached(caches)).includes(`snapshot/${PART.name}`), "kept beside the start files");
  await until(() => page.told.length > 0, "the op graphics");

  page.say("again"); // a part that landed is not fetched again
  assert.deepEqual(page.header(), [1, PART.size, 0], "still the landed copy: no retry");
  await sleep(20);
  assert.equal(f.modes.length, 1);
});

test("graphics part: the worker says it is damaged: dropped from the Cache, pending again (tries + 1), and fetched again with cache reload", async () => {
  const caches = fakeCaches();
  const f = partFetch([1, 2]);
  const page = lazyPage(f.fetch, caches);

  const done = await page.eng.download();
  await startWorker(page.eng, done.build);
  await f.release();
  await until(() => page.states.at(-1) === "landed", "landed");

  page.say("damaged");
  assert.deepEqual(page.header(), [0, 0, 1], "pending at once, one more try");
  await until(() => f.modes.length === 2, "the second fetch");
  assert.deepEqual(f.modes, ["no-cache", "reload"], "not the HTTP cache's copy, revalidated or not");
  assert.ok(!(await cached(caches)).includes(`snapshot/${PART.name}`), "the damaged copy is out of the Cache");

  await f.release();
  await until(() => page.states.at(-1) === "landed", "landed again");
  assert.deepEqual(page.header(), [1, PART.size, 1]);
  assert.deepEqual(partBytes(page.got.sab!), content(PART.size, 2), "the fresh copy");

  const cache = await caches.open("dofile-snapshot-777");
  assert.deepEqual(new Uint8Array(await (await cache.match(PART_URL))!.arrayBuffer()), content(PART.size, 2));
});

test("graphics part: after a damaged copy, a re-fetch that fails is retried with cache reload too, until a copy lands", async () => {
  const caches = fakeCaches();
  const f = partFetch([1, "offline", 2]);
  const page = lazyPage(f.fetch, caches);

  const done = await page.eng.download();
  await startWorker(page.eng, done.build);
  await f.release();
  await until(() => page.states.at(-1) === "landed", "landed");

  await sleep(5);
  page.say("damaged");
  await f.release();
  await until(() => page.states.at(-1) === "failed", "the re-fetch failed");

  await sleep(5);
  page.say("again");
  await f.release();
  await until(() => page.states.at(-1) === "landed", "landed again");

  assert.deepEqual(partBytes(page.got.sab!), content(PART.size, 2), "the fresh copy");
  assert.deepEqual(f.modes, ["no-cache", "reload", "reload"], "a 304 would hand back the damaged copy");
});

test("graphics part: a second damaged copy in a row starts no fetch without a graph: the part fails and is dropped from the Cache; a graph's `again` fetches it once more", async () => {
  const caches = fakeCaches();
  const f = partFetch([1, 2, 3]);
  const page = lazyPage(f.fetch, caches);

  const done = await page.eng.download();
  await startWorker(page.eng, done.build);

  const landings = () => page.states.filter((s) => s === "landed").length;
  await f.release();
  await until(() => landings() === 1, "landed");

  page.say("damaged"); // copy 0
  await f.release();
  await until(() => landings() === 2, "copy 1 landed");

  await sleep(5);
  page.say("damaged"); // copy 1, fetched right after the damaged copy 0
  await sleep(20);
  assert.equal(f.modes.length, 2, "no third fetch");
  assert.equal(page.states.at(-1), "failed");
  const [state, , tries] = page.header();
  assert.deepEqual([state, tries], [PART_FAILED, 1], "failed, on the same copy");
  assert.ok(!(await cached(caches)).includes(`snapshot/${PART.name}`), "copy 1 is out of the Cache: a reload fetches");

  page.say("again"); // a graph asks
  await f.release();
  await until(() => landings() === 3, "copy 2 landed");
  assert.deepEqual(page.header(), [PART_LANDED, PART.size, 2]);
  assert.deepEqual(f.modes, ["no-cache", "reload", "reload"], "still past the HTTP cache");
});

// Node has no window events: a stand-in for addEventListener("online", ..., { once: true }). @returns the listeners
function fakeOnline(t: { after(f: () => void): void }) {
  const online: (() => void)[] = [];
  const had = Object.getOwnPropertyDescriptor(globalThis, "addEventListener");

  Object.defineProperty(globalThis, "addEventListener", {
    configurable: true,
    writable: true,
    value: (type: string, f: () => void) => type === "online" && online.push(f),
  });

  t.after(() => {
    if (had) Object.defineProperty(globalThis, "addEventListener", had);
    else delete (globalThis as { addEventListener?: unknown }).addEventListener;
  });
  return online;
}

test("graphics part: one `online` listener per part: a failure sets it, and again once it has fired, not each failure; so does the failure for a second damaged copy in a row", async (t) => {
  const online = fakeOnline(t);
  const caches = fakeCaches();
  const f = partFetch(["offline", "offline", 3, 4, 5]);
  const page = lazyPage(f.fetch, caches);
  const done = await page.eng.download();
  await startWorker(page.eng, done.build);

  const ended = (state: string, n: number) =>
    until(() => page.states.at(-1) === state && f.modes.length === n, `fetch ${n} ${state}`);

  await f.release();
  await ended("failed", 1);
  page.say("again");
  await f.release();
  await ended("failed", 2);
  assert.equal(online.length, 1, "the second failure adds no listener");

  online.shift()!(); // back online
  await f.release();
  await ended("landed", 3);

  page.say("damaged"); // copy 2
  await f.release();
  await ended("landed", 4);

  page.say("damaged"); // copy 3, fetched right after a damaged copy: the part fails
  assert.equal(page.states.at(-1), "failed");
  assert.equal(online.length, 1, "a failed copy waits for the browser too");

  online.shift()!();
  await f.release();
  await ended("landed", 5);
  assert.deepEqual(page.header(), [PART_LANDED, PART.size, 4]);
});

test("graphics part: a failed fetch writes the reason with state failed; the worker's `again` fetches it once more, and so does the browser coming back online", async (t) => {
  const online = fakeOnline(t);
  const caches = fakeCaches();
  const f = partFetch(["offline", "offline", 3]);
  const page = lazyPage(f.fetch, caches);
  const done = await page.eng.download();
  await startWorker(page.eng, done.build);

  await f.release();
  await until(() => page.states.at(-1) === "failed", "failed");

  const reason = () => {
    const [state, n] = page.header();
    assert.equal(state, 2);
    return text(new Uint8Array(page.got.sab!, PART_HEADER, n).slice());
  };

  assert.match(reason(), /^the graphics files could not be downloaded \(fetch failed\)/);
  assert.equal(online.length, 1, "a retry waits for the browser to be back online");
  assert.ok(!(await cached(caches)).includes(`snapshot/${PART.name}`));

  page.say("again");
  assert.deepEqual(page.header(), [0, 0, 1], "pending at once, one more try");
  await f.release();
  await until(() => page.states.at(-1) === "failed", "failed again");
  assert.equal(page.header()[2], 1, "the try a waiting graph asked for has failed: tries moved on from its askedOn");
  assert.match(reason(), /could not be downloaded/);
  await sleep(5);

  online.shift()!(); // back online
  assert.deepEqual(page.header(), [0, 0, 2]);
  await f.release();
  await until(() => page.states.at(-1) === "landed", "landed");
  assert.deepEqual(page.header(), [1, PART.size, 2]);
  assert.deepEqual(partBytes(page.got.sab!), content(PART.size, 3));
  assert.deepEqual(f.modes, ["no-cache", "no-cache", "no-cache"], "a failed fetch is not a damaged copy");
});

test("graphics part: an `again` or `damaged` from a worker that has ended is dropped; the live worker's is not", async () => {
  const caches = fakeCaches();
  const f = partFetch(["offline", 2]);
  const page = lazyPage(f.fetch, caches);
  const done = await page.eng.download();
  await startWorker(page.eng, done.build);

  await f.release();
  await until(() => page.states.at(-1) === "failed", "failed");
  const ended = page.got.port!;
  page.eng.end(live(page.eng), { kind: "reset", reset: "user", reason: "session reset: reset by you." });
  await startWorker(page.eng, done.build);

  ended.onmessage!({ data: { graphics: "again", copy: 0 } });
  await sleep(20);
  assert.equal(f.modes.length, 1, "the ended worker's again fetches nothing");
  assert.equal(page.header()[0], PART_FAILED);

  page.say("again");
  await f.release();
  await until(() => page.states.at(-1) === "landed", "landed");
  ended.onmessage!({ data: { graphics: "damaged", copy: 1 } });
  await sleep(20);
  assert.equal(f.modes.length, 2, "the ended worker's damaged fetches nothing");
  assert.deepEqual(page.header(), [PART_LANDED, PART.size, 1]);
});

test("graphics part: an older build's part that failed is not fetched again when the browser is back online; the new build's part is", async (t) => {
  const online = fakeOnline(t);
  const caches = fakeCaches();
  const f = partFetch(["offline", "offline", 3]);
  const page = lazyPage(f.fetch, caches);
  const done = await page.eng.download();
  await startWorker(page.eng, done.build);

  await f.release();
  await until(() => page.states.at(-1) === "failed", "the old build's part failed");

  page.eng.end(live(page.eng), { kind: "reset", reset: "user", reason: "session reset: reset by you." });
  await startWorker(page.eng, { ...done.build!, built: 778 });
  await f.release();
  await until(() => page.states.at(-1) === "failed" && f.modes.length === 2, "the new build's part failed");

  assert.equal(online.length, 2, "each part has its listener");

  for (const back of online.splice(0)) back(); // back online
  await f.release();
  await until(() => page.states.at(-1) === "landed", "the new build's part landed");
  await sleep(20);
  assert.equal(f.modes.length, 3, "only the new build's part is fetched");
});

test("graphics part: an `again` or `damaged` naming a copy the page has replaced is dropped: the same damage said by two graphs, a late one after the next copy landed (race 13), a late again", async () => {
  const caches = fakeCaches();
  const f = partFetch([1, 2, "offline"]);
  const page = lazyPage(f.fetch, caches);
  const done = await page.eng.download();
  await startWorker(page.eng, done.build);

  await f.release();
  await until(() => page.states.at(-1) === "landed", "copy 0 landed");

  page.say("damaged", 0);
  page.say("damaged", 0); // a second graph of the same run
  await f.release();
  await until(() => page.states.at(-1) === "landed" && f.modes.length === 2, "copy 1 landed");
  page.say("damaged", 0); // late: copy 1 is a good copy
  await sleep(20);
  assert.equal(f.modes.length, 2);
  assert.deepEqual(page.header(), [PART_LANDED, PART.size, 1], "copy 1 kept");

  page.say("damaged", 1); // right after a damaged copy: the part fails
  page.say("again", 1);
  await f.release();
  await until(() => page.states.at(-1) === "failed" && f.modes.length === 3, "copy 2 failed");
  page.say("again", 1); // late: copy 2's failure is for the next graph to find
  await sleep(20);
  assert.equal(f.modes.length, 3);

  assert.equal(page.header()[0], PART_FAILED);
  assert.equal(page.header()[2], 2);
});

// what the listeners saw, one line each: the state, the bytes received, and the reason's first words when failed
const progressLines = (seen: GraphicsProgress[]) =>
  seen.map((p) => `${p.state} ${p.received}/${p.total}${p.error ? `: ${p.error.split(" (")[0]}` : ""}`);

test("graphics part: the progress the listeners see, for a miss with its bytes, a damage, a failed re-fetch, a retry, and a Cache hit on the next page", async () => {
  const caches = fakeCaches();
  const f = partFetch([1, "offline", 3]);
  const page = lazyPage(f.fetch, caches);
  const done = await page.eng.download();
  await startWorker(page.eng, done.build);

  await f.release();
  await until(() => page.states.at(-1) === "landed", "landed");
  page.say("damaged");
  await f.release();
  await until(() => page.states.at(-1) === "failed", "the re-fetch failed");
  page.say("again");
  await f.release();
  await until(() => page.states.at(-1) === "landed", "landed again");

  const n = String(PART.size);
  assert.deepEqual(progressLines(page.seen), [
    `pending 0/${n}`, // download(): the dialog shows the part's size
    `fetching 0/${n}`, // the Cache missed
    `fetching ${n}/${n}`,
    `landed ${n}/${n}`,
    `pending 0/${n}`, // damaged: fetched again
    `fetching 0/${n}`, // the damaged copy was dropped from the Cache
    `failed 0/${n}: the graphics files could not be downloaded`,
    `pending 0/${n}`, // the worker's again
    `fetching 0/${n}`,
    `fetching ${n}/${n}`,
    `landed ${n}/${n}`,
  ]);

  // the next page finds copy 3 in the Cache: pending until it is read, then landed, never fetching
  const next = lazyPage(f.fetch, caches);
  await startWorker(next.eng, (await next.eng.download()).build);
  await until(() => next.states.at(-1) === "landed", "landed from the Cache");
  assert.deepEqual(progressLines(next.seen), [`pending 0/${n}`, `landed ${n}/${n}`]);
  assert.equal(f.modes.length, 3, "no fetch for the Cache's copy");
});

test("graphics part: a new build's part takes over the listeners; the old build's download, still on its way, says nothing to them", async () => {
  const caches = fakeCaches();
  const f = partFetch([1, 2]);
  const page = lazyPage(f.fetch, caches);
  const done = await page.eng.download();
  await startWorker(page.eng, done.build);

  await until(() => f.modes.length === 1, "the old build's fetch");
  page.eng.end(live(page.eng), { kind: "reset", reset: "user", reason: "session reset: reset by you." });
  await startWorker(page.eng, { ...done.build!, built: 778 });
  await until(() => f.modes.length === 2, "the new build's fetch");

  const before = page.seen.length;
  await f.release(); // the old build's copy arrives
  await sleep(20);
  assert.deepEqual(progressLines(page.seen.slice(before)), [], "nothing of the old part");

  await f.release();
  await until(() => page.states.at(-1) === "landed", "the new part landed");
});

test("graphics part without a shared buffer (no cross-origin isolation): download() fetches it with the start files into the Cache and counts it; cached() checks it", async (t) => {
  // gone from this thread, as on a page without cross-origin isolation
  const shared = globalThis.SharedArrayBuffer;
  Reflect.deleteProperty(globalThis, "SharedArrayBuffer");
  t.after(() => {
    globalThis.SharedArrayBuffer = shared;
  });

  const caches = fakeCaches();
  const f = partFetch([1]);
  const eng = client(f.fetch, caches, {
    startFiles: { base: `${BASE}start-files.json`, ...LAZY } as StartFiles & { base: string },
  });

  const seen: { received: number; total: number }[] = [];
  const said: string[] = [];
  eng.onGraphics((p) => said.push(p.state));
  const downloading = eng.download({ onProgress: (p) => seen.push(p) });
  await f.release();
  const done = await downloading;

  assert.deepEqual(said, [], 'no "after the start" line: nothing follows the start');
  assert.deepEqual(
    { ...done, build: null },
    { cached: true, received: LAZY.download, total: LAZY.download, build: null },
    "the part is counted in the total",
  );
  assert.deepEqual(seen[0], { received: 0, total: LAZY.download });
  assert.deepEqual(f.modes, ["no-cache"], "fetched once, with the start files");
  assert.ok((await cached(caches)).includes(`snapshot/${PART.name}`), "kept with the start files");
  assert.equal(await eng.cached(), true);

  // a start whose unpack of the part threw deleted it from the Cache: the next start downloads it again
  await (await caches.open("dofile-snapshot-777")).delete(PART_URL);
  assert.equal(await eng.cached(), false, "the part is a start file");
});

test("a worker that could not open the file store: `started` says so, the store is detached, and storeError keeps the error's name; a VersionError is start-failed, reason updated", async () => {
  const newer = "The requested version (1) is less than the existing version (2).";
  for (const [name, message, wanted] of [
    ["QuotaExceededError", "the quota is full", { type: "started", storeFailure: "open" }],
    ["ErrnoError", "file system error EISDIR", { type: "started", storeFailure: "copy" }],
    ["VersionError", newer, { type: "start-failed", reason: "updated", detail: newer }],
  ] as const) {
    const store = fakeStore();
    const { eng } = scripted(
      (m, post) => {
        if (m.op === "startup")
          post({
            id: m.id,
            result: { mode: "normal", storeError: { name, message, cause: name === "ErrnoError" ? "copy" : "open" } },
          });
        else starts(m, post);
      },
      { store },
    );

    const said: Said = [];
    await startWorker(eng, null, said).catch(() => {});
    assert.deepEqual(said.at(-1), wanted, name);
    assert.equal(store.sync, null, `${name}: the store is detached`);
    if (name !== "VersionError")
      assert.deepEqual(eng.storeError, { name, message, cause: name === "ErrnoError" ? "copy" : "open" });
  }
});

test("the worker says its folder fell out of step after a run: `crashed`, cause folder", async () => {
  const { eng, workers } = scripted(starts);
  const said: Said = [];
  await startWorker(eng, null, said);

  workers[0].onmessage!({ data: { folderError: "file system error EISDIR" } });
  assert.deepEqual(said.at(-1), {
    type: "crashed",
    cause: "folder",
    reason: "unknown",
    detail: "file system error EISDIR",
  });
});
