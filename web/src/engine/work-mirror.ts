// The worker's copy of the user's files, in the in-memory folder /work: filled from the store, kept up with the page's
// changes through the journal, and the source of what a run wrote. SPEC section 7 has the contract.

import type { FileInfo, PageError, SavedRun, StoreCause, StoreError } from "./types.ts";

import type { AppliedRun, FileStore, RunChange, StoreCopy } from "./store.ts";
import { HIDDEN, within } from "./store.ts";

const QUOTA = "QuotaExceededError";

const AHEAD_MS = 10; // how far past the clock the store may stamp a file
const WAIT_MS = 200;

type Stored = Pick<FileInfo, "dir" | "size"> | null;

interface MirrorPath {
  normalize(path: string): string;
  dirname(path: string): string;
}

export const ROOT = "/work";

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
export type MirrorStore = Pick<FileStore, "takeAll" | "applyRun">;

export class WorkMirror {
  readonly #fs: MirrorFS;
  readonly #path: MirrorPath;
  readonly #errorOf: (e: unknown) => PageError;
  #store: MirrorStore | null = null;
  #storeError: StoreError | null = null;
  #outOfStep: string | null = null;
  // what a run wrote and the store refused, with what the store has there instead; the next run tries again
  #unsaved = new Map<string, Stored>();

  constructor(fs: MirrorFS, path: MirrorPath, errorOf: (e: unknown) => PageError) {
    this.#fs = fs;
    this.#path = path;
    this.#errorOf = errorOf;
  }

  get storeError(): StoreError | null {
    return this.#storeError;
  }

  takeOutOfStep(): string | null {
    const why = this.#outOfStep;
    this.#outOfStep = null;
    return why;
  }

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

  pathInRoot(path: string): string {
    const full = this.#path.normalize(`${ROOT}/${path}`);
    if (full !== ROOT && !full.startsWith(`${ROOT}/`)) throw new Error(`not in the working folder: ${path}`);
    return full;
  }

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

  async sync(): Promise<void> {
    if (this.#store) this.#takePageVersion(await this.#store.applyRun([], this.#refusedFiles()));
  }

  /**
   * Lists /work, to compare with after the run. File times have 1 ms steps, so it first waits until the clock is past
   * the newest file: then whatever the run writes gets a later time, even at the same size. A file from further in the
   * future (the clock was wrong) is not waited for: any rewrite changes its time anyway.
   */
  beforeRun(): FileInfo[] {
    const before = this.walk();
    const now = Date.now();
    const newest = before.reduce((m, f) => (f.mtime <= now + AHEAD_MS ? Math.max(m, f.mtime) : m), 0);
    const until = performance.now() + WAIT_MS;
    while (Date.now() <= newest) {
      if (performance.now() > until) break; // the system clock was set back meanwhile
    }
    return before;
  }

  /**
   * Finds what the run changed by time and by size. Both are needed: MEMFS does not stamp a truncation, so a run that
   * empties a file changes only its size.
   */
  async saveRun(before: FileInfo[]): Promise<SavedRun> {
    const was = new Map(before.map((f) => [f.path, f]));

    const stored = (path: string): Stored => {
      const owed = this.#unsaved.get(path);
      return owed !== undefined ? owed : (was.get(path) ?? null);
    };

    const now = new Set<string>();
    const changes: RunChange[] = [];
    const unread: RunChange[] = [];
    let readError: unknown;

    for (const f of this.walk()) {
      now.add(f.path);
      const old = was.get(f.path);
      const touched = !old || old.dir !== f.dir || (!f.dir && (old.size !== f.size || old.mtime !== f.mtime));
      if (!touched && !this.#unsaved.has(f.path)) continue;

      const has = stored(f.path);
      if (f.dir && has?.dir) continue; // deleted and made again
      const status = has ? "modified" : "created";

      try {
        changes.push({ ...f, status, data: f.dir ? undefined : this.#fs.readFile(`${ROOT}/${f.path}`) });
      } catch (e) {
        unread.push({ ...f, status }); // no memory for its copy, say
        readError = e;
      }
    }

    for (const path of new Set([...was.keys(), ...this.#unsaved.keys()])) {
      const has = stored(path);
      if (has && !now.has(path)) changes.push({ path, dir: has.dir, size: 0, mtime: 0, status: "removed" });
    }

    if (!changes.length && !unread.length) return { files: [], skipped: [] };
    if (!this.#store) return { files: [], skipped: [], store_error: this.#storeError!.message };

    let saved: AppliedRun;
    try {
      if (unread.length) throw readError;
      saved = await this.#store.applyRun(changes);
    } catch (e) {
      this.#unsaved = new Map([...changes, ...unread].map((c) => [c.path, stored(c.path)]));
      const refusal = this.#errorOf(e);
      if (!unread.length && refusal.name !== QUOTA) return { files: [], skipped: [], store_error: refusal.message };
      return this.#saveApart(changes, unread, refusal);
    }

    this.#unsaved = new Map();
    this.#takeAfterRun(saved);
    return { files: saved.files, skipped: saved.skipped };
  }

  /**
   * The store had no room for all of the run's files, or some could not be read: saves those that fit, starting with
   * those that need the least room, so that one big file does not keep out the others. Whatever takes a stored file
   * away waits until the rest is saved: it may be the only copy of what a refused file was to replace.
   */
  async #saveApart(changes: RunChange[], unread: RunChange[], refusal: PageError): Promise<SavedRun> {
    const saved: SavedRun = { files: [], skipped: [] };
    let why = unread.length ? null : refusal;

    const removed = changes.filter((c) => c.status === "removed");
    const swapped = changes.filter(
      (c) => c.status !== "removed" && (c.dir ? c.status === "modified" : removed.some((r) => within(r.path, c.path))),
    );
    const waits = (c: RunChange) => c.status === "removed" || swapped.some((s) => within(c.path, s.path));
    const free = changes.filter((c) => !waits(c));
    const folders = free.filter((c) => c.dir);
    const growth = (c: RunChange) => c.size - (this.#unsaved.get(c.path)?.size ?? 0);
    const files = free.filter((c) => c.data).sort((a, b) => growth(a) - growth(b));

    const save = async (batch: RunChange[]) => {
      // an earlier batch took the journal with it: what the page replaced meanwhile is no longer ours to save
      const owed = batch.filter((c) => this.#unsaved.has(c.path));
      if (!owed.length) return true;

      let applied: AppliedRun;
      try {
        applied = await this.#store!.applyRun(owed, this.#refusedFiles());
      } catch (e) {
        why = this.#errorOf(e);
        return false;
      }

      for (const c of owed) this.#unsaved.delete(c.path);
      const owedBefore = new Set(this.#unsaved.keys());
      this.#takeAfterRun(applied);
      saved.files.push(...applied.files);
      saved.skipped.push(...applied.skipped);

      // lost with a folder the page renamed or removed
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

    // they are sorted by growth, so after the first refusal the rest would not fit either
    if (quotaOnly()) for (const f of files) if (!(await save([...above([f]), f]))) break;

    const owed = (c: RunChange) => this.#unsaved.has(c.path);
    const refused = [...files, ...unread].filter(owed);
    if (!refused.length) {
      // else it is the batch just refused
      if (this.#unsaved.size < changes.length) await save(changes);
    } else if (quotaOnly()) {
      // a folder is saved only with all the folders above it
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

  // The run's files are saved by now, so a failure here is not the run's: the page replaces this worker.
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
      // no second copy of the bytes
      this.#fs.writeFile(full, new Uint8Array(bytes), { canOwn: true });
      this.#fs.utime(full, mtime, mtime);
    }
  }

  #takePageVersion({ resync }: AppliedRun): void {
    // rmdir refuses the current folder (EBUSY), and a do-file's `cd` may have left it inside one that goes
    const cwd = this.#fs.cwd();
    if (within(cwd, ROOT)) this.#fs.chdir(ROOT);

    for (const path of resync.paths) {
      if (this.#exists(`${ROOT}/${path}`)) this.#removeTree(`${ROOT}/${path}`);

      this.#forget(path);
    }

    // the page has something in these folders, so a run's deletion of one is dropped
    for (const path of [...resync.infos.map((i) => i.path), ...resync.dirs])
      for (let p = path; p !== "."; p = this.#path.dirname(p)) this.#unsaved.delete(p);

    this.#putRecords(resync);
    for (const path of resync.dirs) this.#fs.mkdirTree(`${ROOT}/${path}`);
    if (within(cwd, ROOT)) this.#fs.chdir(this.#nearestFolder(cwd));
  }

  #nearestFolder(full: string): string {
    while (full !== ROOT && !(this.#exists(full) && this.#fs.isDir(this.#fs.stat(full).mode)))
      full = this.#path.dirname(full);
    return full;
  }

  #refusedFiles(): string[] {
    return [...this.#unsaved.keys()].filter((p) => {
      const full = `${ROOT}/${p}`;
      return this.#exists(full) && !this.#fs.isDir(this.#fs.stat(full).mode);
    });
  }

  #forget(path: string): void {
    for (const p of [...this.#unsaved.keys()]) if (within(p, path)) this.#unsaved.delete(p);
  }
}
