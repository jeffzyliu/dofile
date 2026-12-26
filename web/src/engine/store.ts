// The visitor's files, in IndexedDB. The engine reads and writes them in /work, which is only a copy in the worker's
// memory.
//
// The journal (`pending`) keeps the two in step. When the page changes a file, the same transaction adds a row that
// says which path changed, and nothing of what it now holds. The worker later reads the rows, copies those paths as the
// store has them by then, and empties the journal. So it does not matter when, or in what order, the worker hears of a
// change.

import type { FileChange, FileInfo, PendingRow } from "./types.ts";

import { zipParts } from "./zip.ts";

const ALL = ["info", "data", "pending"];

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
// "0" is the character after "/"
const under = (path: string) => IDBKeyRange.bound(`${path}/`, `${path}0`, false, true);
// a view's own bytes, not the whole buffer under it
const exact = (data: Uint8Array): ArrayBuffer =>
  data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;

function parents(path: string): string[] {
  const out: string[] = [];
  for (let i = path.indexOf("/"); i > 0; i = path.indexOf("/", i + 1)) out.push(path.slice(0, i));
  return out;
}

async function makeParents(t: IDBTransaction, path: string) {
  const info = t.objectStore("info");
  for (const p of parents(path)) {
    const old = await req(info.get(p));
    if (old && !old.dir) throw new Error(`${p} is a file, not a folder`);
    if (!old) info.put({ path: p, dir: true, size: 0, mtime: Date.now() });
  }
}

async function tree(t: IDBTransaction, path: string): Promise<[FileInfo[], [string, ArrayBuffer][]]> {
  const info = t.objectStore("info");
  const data = t.objectStore("data");
  const top = await req(info.get(path));
  const infos: FileInfo[] = [...(top ? [top] : []), ...(await req(info.getAll(under(path))))];
  return [
    infos,
    await Promise.all(
      infos
        .filter((i) => !i.dir)
        .map(async (i): Promise<[string, ArrayBuffer]> => [i.path, await req(data.get(i.path))]),
    ),
  ];
}

function open(factory: IDBFactory | null | undefined, closed: () => void) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (!factory) return reject(new Error("this browser has no storage for files (IndexedDB)"));

    const r = factory.open(DB_NAME, 1);

    r.onupgradeneeded = () => {
      r.result.createObjectStore("info", { keyPath: "path" });
      r.result.createObjectStore("data");
      r.result.createObjectStore("pending", { autoIncrement: true });
    };

    r.onsuccess = () => {
      r.result.onversionchange = () => {
        r.result.close();
        closed();
      };
      r.result.onclose = closed;
      resolve(r.result);
    };

    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error("the file storage is in use by an older page; close the other dofile tabs"));
  });
}

const DB_NAME = "dofile";

function checkPath(path: string): string {
  const parts = typeof path === "string" ? path.split("/") : [""];
  if (parts[0] === HIDDEN || parts.some((p) => p === "" || p === "." || p === "..")) {
    throw new Error(`not in the working folder: ${path}`);
  }
  return path;
}

class NoSuchFile extends Error {
  override name = "NoSuchFile";
  constructor(path: string) {
    super(`no such file: ${path}`);
  }
}

/** dofile's own files in the working folder: never listed, copied or zipped. */
export const HIDDEN = ".dofile";
export const within = (path: string, top: string) => path === top || path.startsWith(`${top}/`);

export interface RunChange {
  path: string;
  dir: boolean;
  size: number;
  mtime: number;
  status: FileChange["status"];
  data?: Uint8Array;
}
export interface StoreCopy {
  infos: FileInfo[];
  data: [IDBValidKey, ArrayBuffer][];
}
export interface AppliedRun {
  files: FileChange[];
  skipped: string[];
  /** `moves` in the order the page made them, `to` null for a deletion. `paths` holds every name in them. */
  resync: {
    moves: { from: string; to: string | null }[];
    paths: string[];
    infos: FileInfo[];
    data: [string, ArrayBuffer][];
    dirs: string[];
  };
}

export const CONFLICT = "StoreConflict";

export type Expectation = "absent" | Pick<FileInfo, "size" | "mtime">;

export class StoreConflict extends Error {
  declare found: FileInfo | null;
  constructor(message: string, found: FileInfo | null) {
    super(message);
    this.name = CONFLICT;
    this.found = found;
  }
}

export const isConflict = (e: unknown): e is StoreConflict => (e as Error | null)?.name === CONFLICT;

export const isNoSuchFile = (e: unknown): boolean => (e as Error | null)?.name === "NoSuchFile";

export class FileStore {
  declare factory: IDBFactory | null | undefined;
  declare opened: Promise<IDBDatabase> | undefined;
  declare sync: null | (() => void);
  declare blocked: boolean;
  declare onChange: null | ((row: PendingRow) => void);
  declare onClosed: null | (() => void);
  constructor(factory: IDBFactory | null | undefined) {
    this.factory = factory;
    this.opened = undefined;
    this.sync = null; // tells the live worker to read the journal; null while there is none
    this.blocked = false;
    this.onChange = () => {};
    this.onClosed = null;
  }

  /** `onClosed`: the browser closed the database, so /work may hold files the store has lost, which no row can say. */
  attach(sync: FileStore["sync"], { onClosed = null }: { onClosed?: null | (() => void) } = {}) {
    Object.assign(this, { sync, onClosed });
  }

  async tx<T>(stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => T | Promise<T>): Promise<T> {
    this.opened ??= open(this.factory, () => {
      if (this.opened !== mine) return;
      this.opened = undefined;
      try {
        this.onClosed?.();
      } catch (e) {
        console.warn(e);
      }
    }).catch((e) => {
      this.opened = undefined;
      throw e;
    });
    const mine: Promise<IDBDatabase> = this.opened;

    const t = (await mine).transaction(stores, mode);
    const done = new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onabort = () => reject(t.error ?? new Error("the transaction was aborted"));
    });
    done.catch(() => {});

    try {
      const out = await fn(t);
      await done;
      return out;
    } catch (e: any) {
      try {
        t.abort();
      } catch {}
      // a request cut off by the abort says only "aborted"; the transaction knows why
      throw e?.name === "AbortError" && t.error ? t.error : e;
    }
  }

  /**
   * Changes apply in the order they are called, as IndexedDB runs readwrite transactions in the order they were made.
   * Save relies on it: a write called before a rename is moved by it.
   */
  async change<T>(row: PendingRow, fn: (t: IDBTransaction) => T | Promise<T>): Promise<T> {
    if (this.blocked) throw new Error("dofile is open in another tab");

    const sync = this.sync;
    const out = await this.tx(ALL, "readwrite", async (t) => {
      const out = await fn(t);
      // with no worker there is no row: the next one copies the whole store
      if (sync) await req(t.objectStore("pending").add(row));
      return out;
    });

    sync?.();
    try {
      this.onChange?.(row);
    } catch (e) {
      console.warn(e);
    }
    return out;
  }

  // ---- the page's API ----

  async list(): Promise<FileInfo[]> {
    return this.tx(["info"], "readonly", (t) => req(t.objectStore("info").getAll()));
  }

  async read(path: string): Promise<Uint8Array<ArrayBuffer>> {
    checkPath(path);
    const bytes: ArrayBuffer | undefined = await this.tx(["data"], "readonly", (t) =>
      req(t.objectStore("data").get(path)),
    );
    if (!bytes) throw new NoSuchFile(path);
    return new Uint8Array(bytes);
  }

  async write(path: string, data: Uint8Array, expect?: Expectation): Promise<FileInfo> {
    checkPath(path);
    const bytes = exact(data);
    return this.change({ op: "write", path }, async (t) => {
      await makeParents(t, path);
      const old: FileInfo | undefined = await req(t.objectStore("info").get(path));

      if (expect === "absent" && old) throw new StoreConflict(`${path} already exists`, old);
      if (
        expect !== undefined &&
        expect !== "absent" &&
        (old?.dir !== false || old.size !== expect.size || old.mtime !== expect.mtime)
      ) {
        throw new StoreConflict(`${path} changed since it was read`, old ?? null);
      }

      if (old?.dir) throw new Error(`${path} is a folder`);

      const info: FileInfo = {
        path,
        dir: false,
        size: bytes.byteLength,
        // always later than before, so that two versions of a file never look the same to `expect`
        mtime: Math.max(Date.now(), (old?.mtime ?? 0) + 1),
      };

      t.objectStore("info").put(info);
      t.objectStore("data").put(bytes, path);
      return info;
    });
  }

  async info(path: string): Promise<FileInfo | null> {
    checkPath(path);
    return (
      (await this.tx(["info"], "readonly", (t) => req<FileInfo | undefined>(t.objectStore("info").get(path)))) ?? null
    );
  }

  async mkdir(path: string): Promise<void> {
    checkPath(path);
    await this.change({ op: "mkdir", path }, (t) => makeParents(t, `${path}/`));
  }

  async rename(from: string, to: string): Promise<void> {
    checkPath(from);
    checkPath(to);
    if (to === from) return;
    if (to.startsWith(`${from}/`)) throw new Error(`cannot move ${from} into itself`);

    await this.change({ op: "rename", path: from, to }, async (t) => {
      const info = t.objectStore("info");
      const data = t.objectStore("data");

      const old: FileInfo | undefined = await req(info.get(from));
      if (!old) throw new NoSuchFile(from);
      const there: FileInfo | undefined = await req(info.get(to));
      if (there) throw new StoreConflict(`${to} already exists`, there);

      await makeParents(t, to);
      for (const i of [old, ...(old.dir ? await req<FileInfo[]>(info.getAll(under(from))) : [])]) {
        const dest = to + i.path.slice(from.length);
        info.delete(i.path);
        info.put({ ...i, path: dest });
        if (i.dir) continue;
        data.put(await req(data.get(i.path)), dest);
        data.delete(i.path);
      }
    });
  }

  async remove(path: string): Promise<void> {
    checkPath(path);
    await this.change({ op: "remove", path }, (t) => {
      for (const s of ["info", "data"]) {
        t.objectStore(s).delete(path);
        t.objectStore(s).delete(under(path));
      }
    });
  }

  async zip(): Promise<File> {
    const [infos, keys, values] = await this.tx(["info", "data"], "readonly", (t) =>
      Promise.all([
        req(t.objectStore("info").getAll()),
        req(t.objectStore("data").getAllKeys()),
        req(t.objectStore("data").getAll()),
      ]),
    );

    const bytes = new Map(keys.map((k, i) => [k, new Uint8Array(values[i])]));
    const parts = zipParts(
      infos.map((i) => ({
        name: i.dir ? `${i.path}/` : i.path,
        mtime: i.mtime,
        data: bytes.get(i.path) ?? new Uint8Array(0),
      })),
    );

    const d = new Date();
    const two = (n: number) => String(n).padStart(2, "0");
    return new File(parts, `dofile-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.zip`, {
      type: "application/zip",
    });
  }

  // ---- the worker's side ----

  async takeAll(): Promise<StoreCopy> {
    return this.tx(ALL, "readwrite", async (t) => {
      const [infos, keys, values] = await Promise.all([
        req(t.objectStore("info").getAll()),
        req(t.objectStore("data").getAllKeys()),
        req(t.objectStore("data").getAll()),
      ]);
      t.objectStore("pending").clear();
      return { infos, data: keys.map((k, i): [IDBValidKey, ArrayBuffer] => [k, values[i]]) };
    });
  }

  /**
   * Saves what a run did to /work. Where the page changed the same files during the run, the page wins: the run's
   * change is dropped, and `resync` is what the worker must copy back. All in one transaction, so that a page change
   * comes wholly before this or wholly after it. The worker's `sync` is the same with no changes.
   * @param refused - files an earlier call could not save; `changes` does not repeat them.
   * @returns `skipped`: the run's files that were lost because the page renamed or removed their folder.
   */
  async applyRun(changes: RunChange[], refused: string[] = []): Promise<AppliedRun> {
    return this.tx(ALL, "readwrite", async (t) => {
      const info = t.objectStore("info");
      const data = t.objectStore("data");
      const pending = t.objectStore("pending");
      const rows: PendingRow[] = await req(pending.getAll());

      const pageTrees: string[] = [];
      const pageFolders: string[] = []; // made by the page: a run's files in them are kept
      const pageGone: string[] = []; // removed, or the old name of a rename
      const pageTargets: string[] = [];

      for (const r of rows) {
        if (r.op === "mkdir") {
          pageFolders.push(r.path);
        } else {
          pageTrees.push(r.path, ...(r.to ? [r.to] : []));
        }
        if (r.op === "rename" || r.op === "remove") pageGone.push(r.path);
        if (r.op !== "remove") pageTargets.push(r.to ?? r.path);
      }

      const pageHas = (p: string) => pageTrees.some((top) => within(p, top));
      // a run cannot put a file there
      const isPageFolder = (p: string) =>
        pageFolders.includes(p) || [...pageTrees, ...pageFolders].some((path) => path.startsWith(`${p}/`));

      const written: FileChange[] = [];
      const skipped: string[] = [];
      const emptied: string[] = [];
      const replace = [...pageTrees, ...refused.filter((p) => !pageHas(p) && isPageFolder(p))];

      for (const c of changes) {
        if (pageHas(c.path)) {
          if (!c.dir && c.status !== "removed" && pageGone.some((g) => c.path.startsWith(`${g}/`))) {
            skipped.push(c.path);
          }
          continue;
        }

        if (isPageFolder(c.path)) {
          if (c.dir && c.status === "removed") {
            emptied.push(c.path);
          } else if (c.dir) {
            if (!(await req(info.get(c.path)))) info.put({ path: c.path, dir: true, size: 0, mtime: c.mtime });
          } else {
            replace.push(c.path);
          }
          continue;
        }

        if (c.status === "removed") {
          info.delete(c.path);
          data.delete(c.path);
        } else {
          info.put({ path: c.path, dir: c.dir, size: c.size, mtime: c.mtime });
          if (c.dir) {
            data.delete(c.path);
          } else {
            data.put(exact(c.data!), c.path);
          }
        }

        if (!c.dir) written.push({ name: c.path, status: c.status, bytes: c.status === "removed" ? 0 : c.size });
      }

      // deepest first, so that a folder left empty by this goes too
      for (const p of emptied.sort((a, b) => b.length - a.length)) {
        if ((await req(info.count(under(p)))) === 0) info.delete(p);
      }

      pending.clear();

      const paths = [...new Set(replace)].filter((p, _, all) => !all.some((q) => q !== p && within(p, q)));
      const moves = rows.flatMap((r) =>
        r.op === "rename" || r.op === "remove" ? [{ from: r.path, to: r.to ?? null }] : [],
      );
      const resync: AppliedRun["resync"] = { moves, paths, infos: [], data: [], dirs: [] };
      for (const p of paths) {
        const [infos, files] = await tree(t, p);
        resync.infos.push(...infos);
        resync.data.push(...files);
      }

      // the folders made for a file stay, even when that file has gone since
      const kept = pageTargets.flatMap(parents).filter((p) => !resync.infos.some((i) => within(i.path, p)));
      for (const p of new Set([...pageFolders, ...kept])) if ((await req(info.get(p)))?.dir) resync.dirs.push(p);
      return { files: written, skipped, resync };
    });
  }
}

export const openStore = ({ indexedDB = globalThis.indexedDB }: { indexedDB?: IDBFactory | null } = {}) =>
  new FileStore(indexedDB);
