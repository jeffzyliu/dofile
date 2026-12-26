// Shared by the worker, the transport, the store and the page. SPEC.md, sections 6 and 7, says the same: change both.

// ---- what the state machine (machine.ts) and the page share ----

export const SIGINT = 2;

export const BROWSE_ROWS = 50;

export const BREAK_GRACE_MS = 5000;

// "packages" only with ?snapshot=0, "unpack" only without
export type Stage = "download" | "unpack" | "python" | "files" | "packages" | "engine";
/** "updated": the site changed since the page loaded, so only a reload helps. */
export type FailReason = "no-wasm" | "download" | "memory" | "updated" | "unknown";
export interface RunHead {
  kind: "file" | "selection" | "command";
  path?: string;
  lines?: [number, number]; // first and last, 1-based
  fresh_locals: boolean;
}
export type Build = { built: number; files: SnapshotFiles };

// ---- the worker protocol (SPEC section 6) ----

export interface LifecycleOps {
  mount: { args: MountArgs; result: void };
  boot: { args: BootArgs; result: About };
  startup: { args: void; result: Startup };
  run: { args: { code: string } & RunOptions; result: RunResult };
  // tells the worker that the graphics part in the shared buffer has changed
  graphics: { args: void; result: void };
}
/**
 * Ops that change nothing (the data, the results, the macros, the log, /work), so a view may send one at any time.
 * The compiler cannot check that; test/engine.test.ts does.
 */
export interface ReadOps {
  describe: { args: DescribeArgs; result: DataSummary };
  describe_file: { args: { path: string }; result: DataSummary };
  matrix: { args: { name: string; runId: number }; result: MatrixAnswer };
  macros: { args: void; result: Macros };
  browse: { args: DescribeArgs; result: BrowseRows };
  memory: { args: void; result: Memory };
  // /work itself, for the tests: the page reads the store
  files: { args: void; result: FileInfo[] };
  read: { args: { path: string }; result: Uint8Array };
}
/** Carries nothing: the page wrote its changes to the store's journal, and the worker reads them there. */
export interface JournalOps {
  sync: { args: void; result: void };
}
export type Ops = LifecycleOps & ReadOps & JournalOps;
export type Op = keyof Ops;
export type ViewOp = Exclude<keyof ReadOps, "files" | "read">;
export type ToWorker = { [K in Op]: { id: number; op: K; args: Ops[K]["args"] } }[Op];
export type FromWorker =
  | { id: number; result: Ops[Op]["result"] }
  | { id: number; error: string; name: string; type?: string; saved?: SavedRun }
  | { id: number; log: string } // more of a running run's log
  | { stage: Stage }
  | { folderError: string } // /work fell out of step with the store
  | { uncaught: PageError } // thrown outside any op: the worker crashed
  // the graphics part: fetch it again after a failure, or because `copy` was damaged
  | { graphics: "again" | "damaged"; copy: number };

/** "open": the browser's storage could not be read; "copy": its files could not be put into /work. */
export type StoreCause = "open" | "copy";
/** `type` is the Python exception's class, for a PythonError. */
export type PageError = { message: string; name: string; type?: string };
export type StoreError = PageError & { cause: StoreCause };

export type Wheel = string | { name: string; bytes: Uint8Array };
export type BootArgs = {
  wheel: Wheel;
  extraWheels?: Wheel[];
  interruptBuffer?: Int32Array | null;
  // with no shared buffer, boot fetches and writes the graphics part itself
  graphics?: { file: SnapshotFile; sab: SharedArrayBuffer | null };
};

export type MountArgs = {
  indexURL?: string;
  brotli?: string;
  memcap?: number; // MiB
} & (
  | { snapshot: string; built: number; files: SnapshotFiles } // a folder's URL, ending in "/"
  | { snapshot?: undefined; built?: undefined; files?: undefined }
);

export interface About {
  dofile: string;
  engine: "OpenDTA";
  engine_commit: string | null;
  engine_patches: string[];
  stata_version: number;
}

export interface Startup {
  mode: "snapshot" | "normal";
  filesS: number;
  engineS: number;
  fetched?: "download" | "read from cache";
  fetchS?: number;
  unpackS?: number;
  heapS?: number;
  sitePackagesS?: number;
  decoder?: "native" | "wasm" | "none";
  restoreS?: number;
  notCached?: string[];
  runtimeS?: number;
  packagesS?: number;
  storeError?: StoreError;
}

export interface FileInfo {
  path: string;
  dir: boolean;
  size: number;
  mtime: number;
}

/** null: missing "."; ".a" to ".z": extended missing. */
export type Value = number | string | null;
export interface ResultSet {
  scalars: Record<string, Value>;
  macros: Record<string, string>;
  matrices: Record<string, string>; // the size only: "3x3"
}
export interface Results {
  runId: number;
  e: ResultSet;
  r: ResultSet;
  e_changed: boolean;
  r_changed: boolean;
}

export interface RunOptions {
  fresh_locals?: boolean;
  plot_theme?: "light" | "dark"; // for `images` only
}

export interface FileChange {
  name: string;
  status: "created" | "modified" | "removed";
  bytes: number;
}

export type SavedRun = { files: FileChange[]; skipped: string[]; store_error?: string };

export type ResetKind = "break" | "crash" | "user";
/** "storage": the browser closed the file store; "folder": /work fell out of step with it. */
export type CrashCause = "error" | "storage" | "folder";
/** "stopped": another browser tab took the engine. */
export type CutKind = ResetKind | "stopped" | "run-failed";

export interface RunResult {
  rc: number;
  error: string | null;
  error_command: string | null;
  log: string;
  results: Results | null; // null only for a run the machine cut
  nobs: number;
  nvars: number;
  new_graphs: number;
  images: string[]; // base64 PNG, the last 5 at most
  timing?: { engine: number; encode: number; parse: number; save: number }; // seconds
  error_line: number | null; // 1-based, in the text sent; null for an error in a nested do-file
  graph_commands: string[]; // one per entry of `images`, as in graph_lines
  graph_lines: (number | null)[];
  files?: FileChange[];
  store_error?: string;
  skipped?: string[]; // lost with a folder the page removed or renamed during the run
  kind?: CutKind; // only for a run the machine cut
}

export interface Variable {
  name: string;
  type: string;
  format: string;
  label: string | null;
  value_label: string | null;
}
export type DataSummary =
  | {
      nobs: number;
      nvars: number;
      matched: number;
      offset: number;
      variables: Variable[];
      more: number;
      filename: string | null;
    }
  | { error: string };
// names as "eq:name"
export type Matrix = { rows: string[]; cols: string[]; data: Value[][] } | { error: string };
/** `changed`: a later run has replaced the results the page asked about. */
export type MatrixAnswer = Matrix | { changed: true };
export interface Macros {
  locals: Record<string, string>;
  globals: Record<string, string>;
  system_globals: string[];
}
export type BrowseRows =
  | { nobs: number; offset: number; vars: string[]; more: number; rows: string[][] }
  | { error: string };
export interface Memory {
  heap_bytes: number;
  data_bytes: number;
}

export interface DescribeArgs {
  vars?: string;
  offset?: number;
  limit?: number;
}

// ---- client.ts ----

/**
 * By `kind`: "op" is an error the worker answered with, "no-engine" a call with no live worker, "updated" a site newer
 * than the page. The others say why a call was cut; "failed" is also a download that went wrong.
 */
export interface ClientError extends Error {
  kind: "failed" | "failed-twice" | "updated" | "reset" | "stopped" | "no-engine" | "op";
  reason?: "download" | "unknown";
  reset?: ResetKind;
  type?: string;
  saved?: SavedRun;
}

export interface Progress {
  received: number;
  total: number;
}
export interface GraphicsProgress extends Progress {
  state: "pending" | "fetching" | "landed" | "failed";
  error?: string;
}
/** `build` is passed on so that the start need not fetch the list again. */
export type Downloaded = ({ cached: true; received: number; total: number } | { cached: false; why: string }) & {
  build: Build | null;
};

export interface StartFiles {
  built: number;
  buildId: string;
  size: number;
  compressed: number;
  download: number; // compressed, without what came with the page: the size the visitor is told
  snapshot: SnapshotFiles;
  // `path` is relative to the list's URL; `download` is false for what came with the page
  files: { path: string; size: number; compressed: number; download: boolean }[];
}

// ---- the file store (SPEC section 7; store.ts) ----

/** A row of the journal: a page change that /work has not taken yet. */
export interface PendingRow {
  op: "write" | "mkdir" | "remove" | "rename";
  path: string;
  to?: string;
}

// ---- the snapshot (snapshot.ts, scripts/make-snapshot.ts) ----

export interface SnapshotFile {
  name: string;
  raw: number; // decompressed
  size: number;
}
export interface SnapshotFiles {
  snapshot: SnapshotFile;
  bundle: SnapshotFile; // site-packages
  graphics?: SnapshotFile; // matplotlib and what only it needs, fetched after the start
}
export interface SnapshotManifest {
  wheel: string;
  wheelHash: string;
  extraWheels: Record<string, string>; // file name to SHA-256
  pyodide: string;
  built: number;
  // the build's settings; a manifest from before they were recorded lacks the optional ones
  optimize: 0 | 2;
  quality?: number;
  noMpl?: boolean;
  trampoline?: boolean;
  files: SnapshotFiles;
}
