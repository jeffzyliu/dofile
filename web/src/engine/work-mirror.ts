// The worker's copy of the files in /work, an in-memory folder: filled from the store at mount, given the page's changes
// through the journal (`sync`), and a run's changes written back to the store. Contract: SPEC section 7.

import type { FileChange, FileInfo, PageError, StoreCause, StoreError } from "./types.ts";

import type { AppliedRun, FileStore, RunChange, StoreCopy } from "./store.ts";

export const ROOT = "/work";
const HIDDEN = ".dofile";
const QUOTA = "QuotaExceededError";

/** What the mirror uses of Emscripten's file system (Pyodide's `py.FS`). */
export interface MirrorFS {
  readdir(path: string): string[];
  stat(path: string): { mode: number; size: number; mtime: Date };
  isDir(mode: number): boolean;
  analyzePath(path: string): { exists: boolean };
  unlink(path: string): void;
  rmdir(path: string): void;
  mkdirTree(path: string): void;
  writeFile(path: string, data: Uint8Array, opts?: { canOwn?: boolean }): void;
  readFile(path: string): Uint8Array;
  utime(path: string, atime: number, mtime: number): void;
  cwd(): string;
  chdir(path: string): void;
}
/** What the mirror uses of Pyodide's `py.PATH`. */
export interface MirrorPath {
  normalize(path: string): string;
  dirname(path: string): string;
}
/** What the worker uses of the file store: the page's FileStore, or in the Node tests a stand-in. */
export type MirrorStore = Pick<FileStore, "takeAll" | "applyRun">;
export type SavedRun = { files: FileChange[]; skipped: string[]; store_error?: string };

const within = (path: string, top: string) => path === top || path.startsWith(`${top}/`);

export class WorkMirror {
  readonly #fs: MirrorFS;
  readonly #path: MirrorPath;
  readonly #errorOf: (e: unknown) => PageError;
  #store: MirrorStore | null = null;
  #storeError: StoreError | null = null;
  #outOfStep: string | null = null;
  // path -> { status, dir }: what a run did to /work that the store refused to take. The next run tries it again.
  #unsaved = new Map<string, { status: FileChange["status"]; dir: boolean }>();

  /** @param errorOf - turns a thrown value into the error the page is told (the worker's errorForPage). */
  constructor(fs: MirrorFS, path: MirrorPath, errorOf: (e: unknown) => PageError) {
    this.#fs = fs;
    this.#path = path;
    this.#errorOf = errorOf;
  }

  /** Why there is no store (it could not be opened, or its copy failed), or null. */
  get storeError(): StoreError | null {
    return this.#storeError;
  }

  /** Why /work could not take the page's version after a run, once: the worker says it after the run's answer. */
  takeOutOfStep(): string | null {
    const why = this.#outOfStep;
    this.#outOfStep = null;
    return why;
  }

  /**
   * Makes /work and copies the store into it. With no store (the browser refused, or there is no IndexedDB) /work
   * starts empty; storeError says why, and so does the store_error of every run that writes a file.
   * @param storeOf - opens the store; what it throws is the cause "open".
   */
  async copyStore(storeOf: () => MirrorStore): Promise<void> {
    this.#fs.mkdirTree(ROOT);
    let cause: StoreCause = "open";
    try {
      this.#store = storeOf();
      const copy = await this.#store.takeAll();
      cause = "copy";
      this.#putRecords(copy);
    } catch (e) {
      this.#store = null;
      this.#storeError = { ...this.#errorOf(e), cause };
      console.warn(`[dofile] the files are not saved: ${this.#storeError.message}`);
    }
  }

  /** The path in /work of `path`; throws for one outside it. */
  inRoot(path: string): string {
    const full = this.#path.normalize(`${ROOT}/${path}`);
    if (full !== ROOT && !full.startsWith(`${ROOT}/`)) throw new Error(`not in the working folder: ${path}`);
    return full;
  }

  /** Every file and folder in /work, by path inside it, without the hidden folder. */
  walk(dir = ROOT, out: FileInfo[] = []): FileInfo[] {
    for (const name of this.#fs.readdir(dir)) {
      if (name === "." || name === ".." || (dir === ROOT && name === HIDDEN)) continue;
      const full = `${dir}/${name}`;
      const st = this.#fs.stat(full);
      const isDir = this.#fs.isDir(st.mode);
      out.push({ path: full.slice(ROOT.length + 1), dir: isDir, size: isDir ? 0 : st.size, mtime: st.mtime.getTime() });
      if (isDir) this.walk(full, out);
    }
    return out;
  }

  // With no store (mount could not open it) there is no journal to read, and the transport attaches no `sync`: one that
  // arrives before it knows that does nothing.
  async sync(): Promise<void> {
    if (this.#store) this.#takePageVersion(await this.#store.applyRun([]));
  }

  /**
   * Lists /work before a run (saveRun's `before`). A file's time has 1 ms steps: it waits until the clock is past the
   * newest file, so that anything the run writes gets a later time than any file had before (saveRun tells a same-size
   * rewrite by it). A time after now (a clock that was ahead) is left out: any rewrite changes it anyway.
   */
  beforeRun(): FileInfo[] {
    const before = this.walk();
    const now = Date.now();
    const newest = before.reduce((m, f) => (f.mtime <= now ? Math.max(m, f.mtime) : m), 0);
    while (Date.now() <= newest) {
      /* one clock step (up to 100 ms with a clamped clock) */
    }
    return before;
  }

  /**
   * After a run: writes what it did to /work to the store, and /work then takes the page's version of what the page
   * changed meanwhile. Files the run created or changed are written, files that were there before and are gone are
   * deleted, the rest is not read at all.
   * Why modification time and size: the wait in `beforeRun` makes the time enough for any write of one byte or more. A
   * truncation is not stamped by MEMFS (its setattr takes no time with a size, and a write of 0 bytes sets none), so a
   * run that empties a file changes only its size.
   * @param before - beforeRun()'s list.
   * @returns RunResult's `files` and `skipped`, and `store_error` naming what the store refused (the next run then tries
   * those again). A file that cannot be read is named and tried again in the same way.
   * If /work then cannot take the page's version, takeOutOfStep() says why.
   */
  async saveRun(before: FileInfo[]): Promise<SavedRun> {
    const was = new Map(before.map((f) => [f.path, f]));
    const now = new Set<string>();
    const changes: RunChange[] = [];
    const unread: RunChange[] = [];
    let readError: unknown;
    for (const f of this.walk()) {
      now.add(f.path);
      const old = was.get(f.path);
      const failed = this.#unsaved.get(f.path);
      const what = failed
        ? failed.status === "created"
          ? "created"
          : "modified"
        : !old
          ? "created"
          : old.dir !== f.dir || (!f.dir && (old.size !== f.size || old.mtime !== f.mtime))
            ? "modified"
            : null;
      if (!what) continue;
      try {
        changes.push({ ...f, status: what, data: f.dir ? undefined : this.#fs.readFile(`${ROOT}/${f.path}`) });
      } catch (e) {
        unread.push({ ...f, status: what }); // no memory for its copy, say
        readError = e;
      }
    }
    for (const f of before)
      if (!now.has(f.path) && !this.#unsaved.has(f.path)) changes.push({ ...f, status: "removed" });
    for (const [path, failed] of this.#unsaved) {
      // gone now; if the store never had it, there is nothing to delete
      if (!now.has(path) && failed.status !== "created")
        changes.push({ path, dir: failed.dir, size: 0, mtime: 0, status: "removed" });
    }
    if (!changes.length && !unread.length) return { files: [], skipped: [] };
    if (!this.#store) return { files: [], skipped: [], store_error: this.#storeError!.message };
    let saved: AppliedRun;
    try {
      if (unread.length) throw readError;
      saved = await this.#store.applyRun(changes);
    } catch (e) {
      const owed = this.#unsaved;
      this.#unsaved = new Map([...changes, ...unread].map((c) => [c.path, { status: c.status, dir: c.dir }]));
      const refusal = this.#errorOf(e);
      if (!unread.length && refusal.name !== QUOTA) return { files: [], skipped: [], store_error: refusal.message };
      // what the store has of an owed file is not known: none of it, at worst
      const stored = (path: string) => (owed.has(path) ? 0 : (was.get(path)?.size ?? 0));
      return this.#saveApart(changes, unread, stored, refusal);
    }
    this.#unsaved = new Map();
    this.#takeAfterRun(saved);
    return { files: saved.files, skipped: saved.skipped };
  }

  /**
   * The store refused `changes` together for want of room: saves the files that fit, each with the folders it needs, so
   * that one file over the quota does not keep the others (and every later run's) out. What takes a stored file away (a
   * deletion, a folder where a file was or a file where a folder was) waits until all the other files are saved: it may
   * be the only stored copy of what a refused one was to replace. The same when files could not be read (`unread`, which
   * count as refused), but then the store has not been asked yet.
   * @param stored - the bytes the store has of a file, as far as /work tells.
   * @param refusal - why the store refused them together, or why the `unread` could not be read.
   */
  async #saveApart(
    changes: RunChange[],
    unread: RunChange[],
    stored: (path: string) => number,
    refusal: PageError,
  ): Promise<SavedRun> {
    const saved: SavedRun = { files: [], skipped: [] };
    let why = unread.length ? null : refusal; // the store's last refusal
    const removed = changes.filter((c) => c.status === "removed");
    const swapped = changes.filter(
      (c) => c.status !== "removed" && (c.dir ? c.status === "modified" : removed.some((r) => within(r.path, c.path))),
    );
    const waits = (c: RunChange) => c.status === "removed" || swapped.some((s) => within(c.path, s.path));
    const free = changes.filter((c) => !waits(c));
    const folders = free.filter((c) => c.dir);
    const growth = (c: RunChange) => c.size - stored(c.path);
    const files = free.filter((c) => c.data).sort((a, b) => growth(a) - growth(b));
    const save = async (batch: RunChange[]) => {
      // an earlier batch took the journal: what the page replaced meanwhile is not owed any more
      const owed = batch.filter((c) => this.#unsaved.has(c.path));
      if (!owed.length) return true;
      let applied: AppliedRun;
      try {
        applied = await this.#store!.applyRun(owed);
      } catch (e) {
        why = this.#errorOf(e);
        return false;
      }
      for (const c of owed) this.#unsaved.delete(c.path);
      const owedBefore = new Set(this.#unsaved.keys());
      this.#takeAfterRun(applied);
      saved.files.push(...applied.files);
      saved.skipped.push(...applied.skipped);
      // as applyRun lists them: files lost with a folder the page renamed or removed
      for (const { path, dir, status } of [...changes, ...unread])
        if (
          !dir &&
          status !== "removed" &&
          owedBefore.has(path) &&
          !this.#unsaved.has(path) &&
          !applied.resync.paths.includes(path)
        )
          saved.skipped.push(path);
      return true;
    };

    const above = (some: RunChange[]) => folders.filter((d) => some.some((f) => within(f.path, d.path)));
    const quotaOnly = () => !why || why.name === QUOTA;
    if (unread.length) await save([...above(files), ...files]);
    // the first one refused ends it: the rest needs more room (or the store has another fault)
    if (quotaOnly()) for (const f of files) if (!(await save([...above([f]), f]))) break;
    const owed = (c: RunChange) => this.#unsaved.has(c.path);
    const refused = [...files, ...unread].filter(owed);
    if (!refused.length) {
      if (this.#unsaved.size < changes.length) await save(changes); // else it is what was refused
    } else if (quotaOnly()) {
      // a folder goes with all the folders above it, or the store would have it under none
      const short = above(refused);
      await save(folders.filter((d) => !short.some((s) => within(d.path, s.path))));
    }
    if (!this.#unsaved.size) return saved;
    const left = [...changes.filter((c) => c.data), ...unread].filter(owed).map((c) => c.path);
    const names = (left.length ? left : [...this.#unsaved.keys()]).sort();
    const more = names.length > 3 ? ` and ${names.length - 3} more` : "";
    const reasons = new Set<string>();
    if (unread.some(owed)) reasons.add(refusal.message);
    if (why && changes.some((c) => c.data && owed(c))) reasons.add(why.message);
    const held = left.length && removed.some((r) => this.#unsaved.has(r.path));
    saved.store_error =
      `${names.slice(0, 3).join(", ")}${more} (${[...reasons].join("; ") || (why ?? refusal).message})` +
      (held ? "; the files it deleted stay stored until these are kept" : "");
    return saved;
  }

  // The run's files are kept: if /work cannot take the page's version, the page replaces this worker.
  #takeAfterRun(saved: AppliedRun): void {
    try {
      this.#takePageVersion(saved);
    } catch (e) {
      this.#outOfStep = this.#errorOf(e).message;
    }
  }

  #exists(full: string): boolean {
    return this.#fs.analyzePath(full).exists;
  }

  #removeTree(full: string): void {
    if (!this.#fs.isDir(this.#fs.stat(full).mode)) {
      this.#fs.unlink(full);
      return;
    }
    for (const name of this.#fs.readdir(full)) if (name !== "." && name !== "..") this.#removeTree(`${full}/${name}`);
    this.#fs.rmdir(full);
  }

  #putRecords({ infos, data }: Pick<StoreCopy, "infos" | "data">): void {
    const mtimes = new Map(infos.map((i) => [i.path, i.mtime]));
    for (const i of infos) if (i.dir) this.#fs.mkdirTree(`${ROOT}/${i.path}`);
    for (const [path, bytes] of data) {
      const full = `${ROOT}/${path}`;
      const mtime = mtimes.get(path as string) ?? Date.now();
      this.#fs.mkdirTree(this.#path.dirname(full));
      this.#fs.writeFile(full, new Uint8Array(bytes), { canOwn: true }); // the bytes just read: no second copy
      this.#fs.utime(full, mtime, mtime);
    }
  }

  // Puts the page's version of the paths the journal named (applyRun's `resync`) into /work.
  #takePageVersion({ resync }: AppliedRun): void {
    // rmdir refuses the current folder (EBUSY), which a do-file's `cd` may have left inside a folder that goes
    const cwd = this.#fs.cwd();
    if (within(cwd, ROOT)) this.#fs.chdir(ROOT);
    for (const path of resync.paths) {
      if (this.#exists(`${ROOT}/${path}`)) this.#removeTree(`${ROOT}/${path}`);
      this.#forget(path); // /work has the store's version there now: a run's refused write to it is not owed any more
    }
    // Where the store has a folder (above each record it gives, and at each folder the page made), /work may have a
    // file: a run's that the store refused. mkdirTree would pass over it (it ignores EEXIST) and the write under it
    // would fail.
    for (const i of resync.infos) this.#foldersAt(i.path, i.dir);
    for (const path of resync.dirs) this.#foldersAt(path, true);
    this.#putRecords(resync);
    for (const path of resync.dirs) this.#fs.mkdirTree(`${ROOT}/${path}`);
    if (within(cwd, ROOT)) this.#fs.chdir(this.#nearestFolder(cwd));
  }

  // `full`, or the nearest folder above it that is still there.
  #nearestFolder(full: string): string {
    while (full !== ROOT && !(this.#exists(full) && this.#fs.isDir(this.#fs.stat(full).mode)))
      full = this.#path.dirname(full);
    return full;
  }

  // The folders above `path` (and `path` itself, with `self`) are folders in the store: a file /work has at one of them
  // goes, and is not owed any more.
  #foldersAt(path: string, self: boolean): void {
    const parts = path.split("/");
    for (let n = 1; n <= parts.length - (self ? 0 : 1); n++) {
      const p = parts.slice(0, n).join("/");
      const full = `${ROOT}/${p}`;
      if (this.#exists(full) && !this.#fs.isDir(this.#fs.stat(full).mode)) {
        this.#fs.unlink(full);
        this.#forget(p);
      }
    }
  }

  // A run's refused write is owed to the store until the page moves or replaces the file.
  #forget(path: string): void {
    for (const p of [...this.#unsaved.keys()]) if (within(p, path)) this.#unsaved.delete(p);
  }
}
