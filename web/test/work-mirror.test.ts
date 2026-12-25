// The worker's /work mirror (src/engine/work-mirror.ts) on an in-memory file system and a fake store; files.test.ts runs
// it in the real worker over IndexedDB. The last tests here use the real store with a quota on all it holds.

import assert from "node:assert/strict";
import { posix } from "node:path";
import { test } from "node:test";
import "fake-indexeddb/auto";

import { IDBFactory } from "fake-indexeddb";

import type { AppliedRun, RunChange, StoreCopy } from "../src/engine/store.ts";
import { openStore } from "../src/engine/store.ts";
import type { MirrorFS, MirrorStore } from "../src/engine/work-mirror.ts";
import { WorkMirror } from "../src/engine/work-mirror.ts";

const DIR = 0o040000;
const FILE = 0o100000;
type Node = { dir: boolean; data: Uint8Array; mtime: number };
const errno = (n: number) => Object.assign(new Error(`errno ${n}`), { errno: n });

// MEMFS as the mirror sees it: a write stamps the time, a truncation does not (truncate), mkdirTree passes over a file.
function memfs() {
  const nodes = new Map<string, Node>([["/", { dir: true, data: new Uint8Array(), mtime: 0 }]]);
  const parentIsDir = (p: string) => nodes.get(posix.dirname(p))?.dir === true;
  let cwd = "/";
  const fs: MirrorFS & { failWrites: boolean } = {
    failWrites: false,
    cwd: () => cwd,
    chdir(p) {
      if (!nodes.get(p)?.dir) throw errno(44);
      cwd = p;
    },
    readdir: (p) => [
      ".",
      "..",
      ...[...nodes.keys()].filter((k) => k !== p && posix.dirname(k) === p).map((k) => posix.basename(k)),
    ],
    stat(p) {
      const n = nodes.get(p);
      if (!n) throw errno(44);
      return { mode: n.dir ? DIR : FILE, size: n.dir ? 4096 : n.data.length, mtime: new Date(n.mtime) };
    },
    isDir: (mode) => (mode & 0o170000) === DIR,
    analyzePath: (p) => ({ exists: nodes.has(p) }),
    unlink(p) {
      if (nodes.get(p)?.dir !== false) throw errno(31);
      nodes.delete(p);
    },
    rmdir(p) {
      if (fs.readdir(p).length > 2) throw errno(55);
      if (p === cwd) throw errno(10); // EBUSY
      nodes.delete(p);
    },
    mkdirTree(p) {
      let at = "";
      for (const part of p.split("/").filter(Boolean)) {
        at += `/${part}`;
        if (!nodes.has(at)) nodes.set(at, { dir: true, data: new Uint8Array(), mtime: Date.now() });
      }
    },
    writeFile(p, data) {
      if (fs.failWrites || !parentIsDir(p) || nodes.get(p)?.dir) throw errno(54);
      nodes.set(p, { dir: false, data: data.slice(), mtime: Date.now() });
    },
    readFile(p) {
      const n = nodes.get(p);
      if (!n || n.dir) throw errno(44);
      return n.data.slice();
    },
    utime(p, _atime, mtime) {
      nodes.get(p)!.mtime = mtime;
    },
  };
  return { fs, nodes };
}

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder().decode(data);
const noResync = (): AppliedRun["resync"] => ({ paths: [], infos: [], data: [], dirs: [] });
const record = (path: string, body: string, mtime: number) => ({
  info: { path, dir: false, size: bytes(body).length, mtime },
  data: [path, bytes(body).buffer] as [string, ArrayBuffer],
});

// The store as the mirror sees it: what takeAll gives, and per applyRun what it was given and what the page changed.
function fakeStore(copy: StoreCopy = { infos: [], data: [] }) {
  const store = {
    runs: [] as RunChange[][],
    refuse: null as Error | null,
    quota: Number.POSITIVE_INFINITY, // the most bytes one transaction may write
    resync: noResync(),
    takeAll: async () => copy,
    async applyRun(changes: RunChange[]): Promise<AppliedRun> {
      store.runs.push(changes);
      if (store.refuse) throw store.refuse;
      if (changes.reduce((n, c) => n + (c.data?.length ?? 0), 0) > store.quota)
        throw Object.assign(new Error("quota"), { name: "QuotaExceededError" });
      const resync = store.resync;
      store.resync = noResync();
      return { files: changes.map((c) => ({ name: c.path, status: c.status, bytes: c.size })), skipped: [], resync };
    },
  };
  return store;
}

async function mirrorOf(copy?: StoreCopy) {
  const { fs, nodes } = memfs();
  const store = fakeStore(copy);
  const mirror = new WorkMirror(fs, posix, (e) => ({ message: (e as Error).message, name: (e as Error).name }));
  await mirror.copyStore(() => store as MirrorStore);
  const file = (path: string) => nodes.get(`/work/${path}`);
  const write = (path: string, body: string) => fs.writeFile(`/work/${path}`, bytes(body));
  return { fs, nodes, store, mirror, file, write };
}
const changed = (changes: RunChange[] | undefined) => (changes ?? []).map((c) => `${c.status} ${c.path}`).sort();

test("mount's copy puts each record in /work with its time; the hidden folder is not listed", async () => {
  const a = record("a.do", "display 1\n", 1700000000000);
  const b = record("data/b.csv", "x\n1\n", 1700000001000);
  const { mirror, write, fs } = await mirrorOf({
    infos: [{ path: "data", dir: true, size: 0, mtime: 1 }, a.info, b.info],
    data: [a.data, b.data],
  });
  fs.mkdirTree("/work/.dofile");
  write(".dofile/x", "hidden");
  assert.deepEqual(
    mirror
      .walk()
      .map(({ path, dir, size, mtime }) => [path, dir, size, dir ? 0 : mtime])
      .sort(),
    [
      ["a.do", false, 10, 1700000000000],
      ["data", true, 0, 0],
      ["data/b.csv", false, 4, 1700000001000],
    ],
  );
  assert.equal(mirror.storeError, null);
});

test("a store that cannot be opened, or whose copy fails, leaves /work empty and says why; a run then says it too", async () => {
  const { fs } = memfs();
  const opened = new WorkMirror(fs, posix, (e) => ({ message: (e as Error).message, name: "QuotaExceededError" }));
  await opened.copyStore(() => {
    throw new Error("refused");
  });
  assert.deepEqual(opened.storeError, { message: "refused", name: "QuotaExceededError", cause: "open" });
  await opened.sync(); // no store: nothing to read
  fs.writeFile("/work/out.csv", bytes("1"));
  assert.deepEqual(await opened.saveRun([]), { files: [], skipped: [], store_error: "refused" });

  const { fs: fs2 } = memfs();
  const copied = new WorkMirror(fs2, posix, (e) => ({ message: (e as Error).message, name: "Error" }));
  const a = record("a.do", "x", 1);
  fs2.failWrites = true;
  await copied.copyStore(() => fakeStore({ infos: [a.info], data: [a.data] }));
  assert.equal(copied.storeError?.cause, "copy");
});

test("sync puts the page's version of each path the journal named into /work: a write, a remove, a rename, a mkdir", async () => {
  const { mirror, store, file, write, nodes } = await mirrorOf();
  write("old.do", "old");
  nodes.set("/work/gone", { dir: true, data: new Uint8Array(), mtime: 1 });
  write("gone/x.do", "x");
  const saved = record("a.do", "page's", 5);
  const moved = record("new.do", "old", 6);
  store.resync = {
    paths: ["a.do", "gone", "old.do", "new.do"],
    infos: [saved.info, moved.info],
    data: [saved.data, moved.data],
    dirs: ["made/sub"],
  };
  await mirror.sync();
  assert.deepEqual(changed(store.runs[0]), [], "sync takes the journal with no changes");
  assert.equal(text(file("a.do")!.data), "page's");
  assert.equal(file("a.do")!.mtime, 5);
  assert.equal(file("gone"), undefined);
  assert.equal(file("gone/x.do"), undefined);
  assert.equal(file("old.do"), undefined);
  assert.equal(text(file("new.do")!.data), "old");
  assert.equal(file("made/sub")?.dir, true);
});

test("a run: created, a same-size rewrite (time only), emptied (size only), deleted and renamed files; the rest is not read", async () => {
  const recs = ["same.do", "rewrite.do", "empty.do", "delete.do", "from.do"].map((p) => record(p, "12345", 1));
  const { mirror, store, fs, nodes, write } = await mirrorOf({
    infos: recs.map((r) => r.info),
    data: recs.map((r) => r.data),
  });
  const now = Date.now(); // the files' time is the clock's: beforeRun must wait past it for the rewrite to show
  for (const n of nodes.values()) n.mtime = now;
  const before = mirror.beforeRun();
  assert.ok(Date.now() > now, "the clock is past the newest file");
  write("new.do", "n");
  write("rewrite.do", "54321");
  nodes.get("/work/empty.do")!.data = new Uint8Array(); // a truncation: MEMFS stamps no time
  fs.unlink("/work/delete.do");
  write("to.do", text(fs.readFile("/work/from.do")));
  fs.unlink("/work/from.do");
  const read: string[] = [];
  const readFile = fs.readFile;
  fs.readFile = (p) => {
    read.push(p);
    return readFile(p);
  };
  const result = await mirror.saveRun(before);
  assert.deepEqual(changed(store.runs[0]), [
    "created new.do",
    "created to.do",
    "modified empty.do",
    "modified rewrite.do",
    "removed delete.do",
    "removed from.do",
  ]);
  assert.equal(store.runs[0].find((c) => c.path === "empty.do")!.data!.length, 0);
  assert.ok(!read.includes("/work/same.do"), "an untouched file is not read");
  assert.equal(result.files.length, 6);
  assert.equal(result.store_error, undefined);

  const idle = await mirror.saveRun(mirror.beforeRun());
  assert.deepEqual(idle, { files: [], skipped: [] });
  assert.equal(store.runs.length, 1, "a run that changed nothing does not call the store");
});

test("a file the page saved twice in one ms is stamped ahead of the clock: beforeRun waits past it too", async () => {
  const { mirror, nodes, write } = await mirrorOf();
  write("a.do", "1");
  const ahead = Date.now() + 3;
  nodes.get("/work/a.do")!.mtime = ahead;
  mirror.beforeRun();
  assert.ok(Date.now() > ahead);
});

test("a write the store refused is tried again by the next run, until the page replaces the file", async () => {
  const a = record("a.do", "a", 1);
  const { mirror, store, write } = await mirrorOf({ infos: [a.info], data: [a.data] });
  let before = mirror.beforeRun();
  write("out.csv", "1");
  write("a.do", "changed");
  store.refuse = Object.assign(new Error("quota"), { name: "QuotaExceededError" });
  assert.deepEqual(await mirror.saveRun(before), { files: [], skipped: [], store_error: "a.do, out.csv (quota)" });

  store.refuse = null;
  before = mirror.beforeRun();
  await mirror.saveRun(before); // this run changed nothing: the refused writes go again
  assert.deepEqual(changed(store.runs.at(-1)), ["created out.csv", "modified a.do"]);

  store.refuse = new Error("quota");
  before = mirror.beforeRun();
  write("out.csv", "2");
  write("a.do", "again");
  await mirror.saveRun(before);
  store.refuse = null;
  const page = record("out.csv", "page's", 9);
  store.resync = { paths: ["out.csv"], infos: [page.info], data: [page.data], dirs: [] };
  await mirror.sync(); // the page wrote out.csv: /work has its version, and the run's is not owed any more
  await mirror.saveRun(mirror.beforeRun());
  assert.deepEqual(changed(store.runs.at(-1)), ["modified a.do"]);
});

test("a file over the quota does not keep the run's other files, or a later run's, from being saved", async () => {
  const { mirror, store, write } = await mirrorOf();
  store.quota = 10;
  let before = mirror.beforeRun();
  write("big.dta", "x".repeat(50));
  write("small.csv", "1");
  let result = await mirror.saveRun(before);
  assert.deepEqual(
    result.files.map((f) => f.name),
    ["small.csv"],
  );
  assert.equal(result.store_error, "big.dta (quota)");

  before = mirror.beforeRun();
  write("later.csv", "2");
  result = await mirror.saveRun(before);
  assert.deepEqual(
    result.files.map((f) => f.name),
    ["later.csv"],
  );
  assert.equal(result.store_error, "big.dta (quota)");

  store.quota = 100;
  result = await mirror.saveRun(mirror.beforeRun());
  assert.deepEqual(changed(store.runs.at(-1)), ["created big.dta"]);
  assert.equal(result.store_error, undefined);
});

test("a run's deletions wait until all its files are kept: the store never loses the old copy to a refused new one", async () => {
  const old = record("old.dta", "12345", 1);
  const { mirror, store, fs, write } = await mirrorOf({ infos: [old.info], data: [old.data] });
  store.quota = 10;
  const before = mirror.beforeRun();
  fs.unlink("/work/old.dta");
  fs.mkdirTree("/work/out");
  fs.mkdirTree("/work/empty");
  write("out/new.dta", "x".repeat(50));
  write("small.csv", "1");
  const result = await mirror.saveRun(before);
  assert.deepEqual(
    result.files.map((f) => f.name),
    ["small.csv", "empty"],
  );
  assert.equal(result.store_error, "out/new.dta (quota); the files it deleted stay stored until these are kept");
  const kept = store.runs.slice(1).filter((r) => !r.some((c) => c.path === "out/new.dta"));
  assert.deepEqual(kept.flatMap(changed), ["created small.csv", "created empty"], "no deletion, and no folder of it");

  store.quota = 100;
  assert.equal((await mirror.saveRun(mirror.beforeRun())).store_error, undefined);
  assert.deepEqual(changed(store.runs.at(-1)), ["created out", "created out/new.dta", "removed old.dta"]);
});

// A quota on all the store holds, as a browser's: what each applyRun leaves is in `kept` (path -> bytes, null a folder).
function limitTotal(store: ReturnType<typeof fakeStore>, quota: number, had: Record<string, number> = {}) {
  const kept = new Map<string, number | null>(Object.entries(had));
  const { applyRun } = store;
  store.applyRun = async (changes) => {
    const next = new Map(kept);
    for (const c of changes) {
      if (c.status === "removed") next.delete(c.path);
      else next.set(c.path, c.dir ? null : c.size);
    }
    store.quota = [...next.values()].reduce<number>((n, size) => n + (size ?? 0), 0) > quota ? -1 : quota;
    const applied = await applyRun(changes);
    kept.clear();
    for (const [path, size] of next) kept.set(path, size);
    return applied;
  };
  return kept;
}

test("files saved apart: no folder is stored without the folder above it", async () => {
  const { mirror, store, fs, write } = await mirrorOf();
  const kept = limitTotal(store, 10);
  const before = mirror.beforeRun();
  fs.mkdirTree("/work/out/empty");
  fs.mkdirTree("/work/other/empty");
  write("out/big", "x".repeat(50));
  write("a", "1");
  await mirror.saveRun(before);
  assert.deepEqual([...kept.keys()].sort(), ["a", "other", "other/empty"]);
});

test("files saved apart: a file stays stored while a folder that takes its place, or a file that fits elsewhere, waits", async () => {
  const d = record("d", "12345", 1);
  const { mirror, store, fs, write } = await mirrorOf({ infos: [d.info], data: [d.data] });
  const kept = limitTotal(store, 20, { d: 5 });
  const before = mirror.beforeRun();
  fs.unlink("/work/d");
  fs.mkdirTree("/work/d/e");
  write("d/small", "1");
  write("d/big", "x".repeat(50));
  write("other", "1");
  const result = await mirror.saveRun(before);
  assert.deepEqual([...kept].sort(), [
    ["d", 5],
    ["other", 1],
  ]);
  assert.equal(result.store_error, "d/big, d/small (quota)");
});

test("files saved apart: one that shrinks goes first and makes room", async () => {
  const big = record("big", "x".repeat(90), 1);
  const { mirror, store, write } = await mirrorOf({ infos: [big.info], data: [big.data] });
  const kept = limitTotal(store, 100, { big: 90 });
  const before = mirror.beforeRun();
  write("big", "x".repeat(60));
  write("new", "x".repeat(20));
  write("huge", "x".repeat(200));
  assert.equal((await mirror.saveRun(before)).store_error, "huge (quota)");
  assert.deepEqual([...kept].sort(), [
    ["big", 60],
    ["new", 20],
  ]);
});

test("a store that fails for another reason than the quota is asked once", async () => {
  const { mirror, store, write } = await mirrorOf();
  store.refuse = new Error("broken");
  const before = mirror.beforeRun();
  write("a", "1");
  write("b", "2");
  assert.equal((await mirror.saveRun(before)).store_error, "broken");
  assert.equal(store.runs.length, 1);
});

test("a file that cannot be read keeps no other out: it is named, holds the run's deletions, and is saved by a later run", async () => {
  const old = record("old.dta", "12345", 1);
  const { mirror, store, fs, write } = await mirrorOf({ infos: [old.info], data: [old.data] });
  const readFile = fs.readFile;
  fs.readFile = (p) => {
    if (p === "/work/out/huge.dta") throw new RangeError("Array buffer allocation failed");
    return readFile(p);
  };
  let before = mirror.beforeRun();
  fs.unlink("/work/old.dta");
  fs.mkdirTree("/work/out");
  write("out/huge.dta", "xxx");
  write("small.csv", "1");
  let result = await mirror.saveRun(before);
  assert.deepEqual(
    result.files.map((f) => f.name),
    ["small.csv"],
  );
  const why = "out/huge.dta (Array buffer allocation failed); the files it deleted stay stored until these are kept";
  assert.equal(result.store_error, why);

  store.quota = 10;
  before = mirror.beforeRun();
  write("big.dta", "x".repeat(50));
  result = await mirror.saveRun(before);
  assert.match(result.store_error!, /^big\.dta, out\/huge\.dta \(Array buffer allocation failed; quota\)/);
  assert.ok(!store.runs.flat().some((c) => c.status === "removed"));

  store.quota = 100;
  fs.readFile = readFile;
  result = await mirror.saveRun(mirror.beforeRun());
  assert.equal(result.store_error, undefined);
  assert.deepEqual(changed(store.runs.at(-1)), [
    "created big.dta",
    "created out",
    "created out/huge.dta",
    "removed old.dta",
  ]);
});

test("files saved apart: one under a folder the page removed meanwhile is skipped, not written again", async () => {
  const { mirror, store, fs, write, file } = await mirrorOf();
  store.quota = 10;
  const before = mirror.beforeRun();
  fs.mkdirTree("/work/out");
  write("out/x.csv", "12345");
  write("a.csv", "1");
  write("big.dta", "x".repeat(50));
  const applyRun = store.applyRun;
  store.applyRun = async (changes) => {
    // the page's removal of out/ is in the journal: the first call that succeeds takes it
    if (store.runs.length === 1) store.resync = { paths: ["out"], infos: [], data: [], dirs: [] };
    return applyRun(changes);
  };
  const result = await mirror.saveRun(before);
  assert.deepEqual(result.skipped, ["out/x.csv"]);
  assert.equal(result.store_error, "big.dta (quota)");
  assert.equal(file("out/x.csv"), undefined);
  assert.ok(!store.runs.slice(1).some((r) => r.some((c) => c.path === "out/x.csv")));
});

test("the page renames, removes or replaces the folder a do-file has cd'd into", async () => {
  const { mirror, store, fs, write, file } = await mirrorOf();
  fs.mkdirTree("/work/proj/code");
  write("proj/code/a.do", "a");
  fs.chdir("/work/proj/code");
  const moved = record("new/code/a.do", "a", 5);
  store.resync = { paths: ["proj", "new"], infos: [moved.info], data: [moved.data], dirs: [] };
  await mirror.sync();
  assert.equal(file("proj"), undefined);
  assert.equal(text(file("new/code/a.do")!.data), "a");
  assert.equal(fs.cwd(), "/work");

  fs.chdir("/work/new/code");
  store.resync = { paths: ["new/code"], infos: [], data: [], dirs: [] };
  await mirror.sync();
  assert.equal(fs.cwd(), "/work/new", "the nearest folder that is left");

  const back = record("new/b.do", "b", 6);
  store.resync = { paths: ["new"], infos: [back.info], data: [back.data], dirs: [] };
  await mirror.sync();
  assert.equal(fs.cwd(), "/work/new", "a folder that is there again is still the current one");
});

test("a /work that cannot take the page's version after a run keeps the run's result and says why once", async () => {
  const { mirror, store, fs, write } = await mirrorOf();
  const before = mirror.beforeRun();
  write("out.csv", "1");
  const page = record("p.do", "page's", 9);
  store.resync = { paths: ["p.do"], infos: [page.info], data: [page.data], dirs: [] };
  fs.failWrites = true;
  const result = await mirror.saveRun(before);
  assert.deepEqual(result.files, [{ name: "out.csv", status: "created", bytes: 1 }]);
  assert.equal(result.store_error, undefined);
  assert.equal(mirror.takeOutOfStep(), "errno 54");
  assert.equal(mirror.takeOutOfStep(), null);
});

test("inRoot refuses a path outside /work", async () => {
  const { mirror } = await mirrorOf();
  assert.equal(mirror.inRoot("a/../b.dta"), "/work/b.dta");
  assert.throws(() => mirror.inRoot("../etc/x"), /not in the working folder/);
});

// ---- over the real store ----

/** A mirror over the real store, which holds `files` and, as a browser's, at most `quota` bytes (now.quota changes it).
 *  `run` is one run of a do-file; `now.beforeSave` is called before each of its transactions (the page's edits meanwhile). */
async function overStore(quota: number, files: Record<string, number> = {}) {
  const store = openStore({ indexedDB: new IDBFactory() });
  const now = { quota, beforeSave: async (_nth: number) => {} };
  const { tx, applyRun } = store;
  store.tx = (stores, mode, fn) =>
    tx.call(store, stores, mode, async (t) => {
      const out = await fn(t);
      if (mode === "readwrite") {
        const used = await new Promise<number>((ok) => {
          const r = t.objectStore("info").getAll();
          r.onsuccess = () => ok(r.result.reduce((n: number, i: { size: number }) => n + i.size, 0));
        });
        if (used > now.quota) throw Object.assign(new Error("quota"), { name: "QuotaExceededError" });
      }
      return out;
    }) as ReturnType<typeof tx<any>>;
  for (const [path, size] of Object.entries(files)) await store.write(path, new Uint8Array(size));
  store.attach(() => {}); // from here a page change is journalled; the tests call mirror.sync() themselves

  const { fs, nodes } = memfs();
  const errorOf = (e: unknown) => ({ message: (e as Error).message, name: (e as Error).name });
  const mirror = new WorkMirror(fs, posix, errorOf);
  await mirror.copyStore(() => store);

  let nth = 0;
  store.applyRun = async (...args) => {
    await now.beforeSave(++nth);
    return applyRun.apply(store, args);
  };
  const remove = (path: string) => {
    const full = `/work/${path}`;
    for (const p of [...nodes.keys()]) if (p === full || p.startsWith(`${full}/`)) nodes.delete(p);
  };
  const write = (path: string, size: number, fill = 0) => {
    fs.mkdirTree(posix.dirname(`/work/${path}`));
    fs.writeFile(`/work/${path}`, new Uint8Array(size).fill(fill));
  };
  const run = async (code: () => void) => {
    nth = 0;
    const before = mirror.beforeRun();
    code();
    return mirror.saveRun(before);
  };
  // path -> bytes, or "dir"
  const kept = async () =>
    Object.fromEntries((await store.list()).map((i) => [i.path, i.dir ? "dir" : i.size])) as Record<string, unknown>;
  const inWork = () => Object.fromEntries(mirror.walk().map((i) => [i.path, i.dir ? "dir" : i.size]));
  return { store, now, mirror, fs, nodes, write, remove, run, kept, inWork, errorOf };
}

test("a file refused twice still counts the bytes the store has of it: it shrinks first and makes room", async () => {
  const { write, run, kept } = await overStore(100, { big: 90 });
  await run(() => {
    write("big", 150);
    write("huge", 200);
  });
  const result = await run(() => {
    write("big", 60);
    write("new", 20);
  });
  assert.equal(result.store_error, "huge (quota)");
  assert.deepEqual(await kept(), { big: 60, new: 20 });
});

test("files in a folder a run deleted and a later one made again are saved while another file is over the quota", async () => {
  const { write, remove, run, kept } = await overStore(100, { "out/a": 5 });
  await run(() => {
    remove("out");
    write("huge", 200);
  });
  for (const path of ["out/r2", "out/r3"]) {
    const { store_error } = await run(() => write(path, 3));
    assert.equal(store_error, "huge (quota); the files it deleted stay stored until these are kept");
  }
  assert.deepEqual(await kept(), { out: "dir", "out/a": 5, "out/r2": 3, "out/r3": 3 });
});

test("a folder the page writes in while a run's files are saved apart stays, though the run deleted it", async () => {
  for (const pageEdits of ["write", "mkdir"]) {
    const { store, now, write, remove, run, kept } = await overStore(100, { huge: 20, "out/a": 5 });
    now.beforeSave = async (nth) => {
      if (nth !== 2) return;
      await store.remove("huge");
      if (pageEdits === "write") await store.write("out/n", new Uint8Array(3));
      else await store.mkdir("out/n");
    };
    await run(() => {
      remove("out");
      write("huge", 200);
      write("small", 1);
    });
    assert.deepEqual(await kept(), { out: "dir", "out/n": pageEdits === "write" ? 3 : "dir", small: 1 });
  }
});

test("a refused file in the place of a stored folder the page writes in goes, and /work has the whole folder again", async () => {
  const { store, mirror, write, remove, run, kept, inWork } = await overStore(100, { "d/e/f": 5 });
  await run(() => {
    remove("d");
    write("d", 200);
  });
  await store.write("d/y", new Uint8Array(3));
  await mirror.sync();
  const all = { d: "dir", "d/e": "dir", "d/e/f": 5, "d/y": 3 };
  assert.deepEqual(inWork(), all);
  assert.deepEqual(await run(() => {}), { files: [], skipped: [] }, "nothing is owed");

  await run(() => {
    remove("d/e");
    write("d/e", 1);
  });
  assert.deepEqual(await kept(), { d: "dir", "d/e": 1, "d/y": 3 });
  const { mirror: next } = {
    mirror: new WorkMirror(memfs().fs, posix, (e) => ({ message: String(e), name: "Error" })),
  };
  await next.copyStore(() => store);
  assert.equal(next.storeError, null, "the next start can copy it");
});

test("a folder the page's write made is in /work too when the file has gone again before the worker heard", async () => {
  const { store, mirror, inWork } = await overStore(100);
  await store.write("out/n", new Uint8Array(3));
  await store.remove("out/n");
  await mirror.sync();
  assert.deepEqual(inWork(), { out: "dir" });
});
