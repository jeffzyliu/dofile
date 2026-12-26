import type {
  BrowseRows,
  CrashCause,
  DataSummary,
  FailReason,
  FileInfo,
  Macros,
  Memory,
  ResetKind,
  Results,
  RunHead,
  Stage,
  StoreCause,
} from "#engine/types.ts";

import type { FailedState, RestingState, TicketedState } from "#engine/machine.ts";

// Defined in engine/types.ts, because engine/ never imports app/.
export type {
  BrowseRows,
  CrashCause,
  DataSummary,
  FailReason,
  FileInfo,
  Macros,
  Memory,
  ResetKind,
  Results,
  RunHead,
  Stage,
};

/** The machine's State without tickets, and with a `message` for the visitor when a start failed. */
export type EngineState = TicketedState | RestingState | (FailedState & { message: string });
export type EngineStateName = EngineState["s"];
export type EngineStateOf<N extends EngineStateName> = Extract<EngineState, { s: N }>;

export interface LastRun extends RunHead {
  rc: number;
  // of the error, in the file; after a Break, of the command that did not start
  line: number | null;
  seconds: number;
  skipped?: string[];
  store_error?: string;
}

/** The text itself lives in CodeMirror. */
export interface EditorTab {
  path: string;
  kind: "text" | "dta";
  dirty: boolean;
}

/**
 * A run adds a head (a single command has none), one text item that grows as the log streams in and is replaced by the
 * whole log at the end, and then its graphs. `unsaved`: files with unsaved edits when the run started, for the note
 * under a nested `do` of one of them. `end` is kept per run, so an older run keeps its own error line.
 */
export type LogItem =
  | { t: "head" }
  | { t: "runhead"; run: RunHead; first: boolean }
  | { t: "text"; text: string; runId?: number; streaming?: boolean; unsaved?: string[]; end?: LastRun }
  | { t: "note"; text: string }
  | { t: "graph"; n: number };

/** `n` counts up until "Clear log" and only the last 20 are kept, so look a graph up by `n`, never by index. */
export interface Graph {
  n: number;
  png: string;
  theme: "light" | "dark";
  from: "run" | "file";
  path?: string;
  command?: string;
  line?: number | null; // in the text sent, which for a selection is not the file's line
  runId?: number;
}

export type Dialog =
  | null
  | { d: "download" }
  | { d: "clash"; path: string; index: number; total: number }
  | { d: "delete"; paths: string[] }
  | { d: "delete-all"; count: number } // of files, not folders
  | { d: "clear-log" }
  | { d: "reset" }
  | { d: "close-tab"; path: string }
  | { d: "other-tab" };
export type DialogName = NonNullable<Dialog>["d"];
export type DialogOf<K extends DialogName> = Extract<NonNullable<Dialog>, { d: K }>;

/**
 * `cause` on "reset" is null unless the engine crashed. `by` on "run-changed": what replaced the file, if not a run.
 */
export type Banner =
  | { b: "reset"; reason: string; kind: ResetKind; cause: CrashCause | null; run: RunHead | null }
  | { b: "storage" }
  | { b: "store-failed"; cause: StoreCause }
  | { b: "download-failed" }
  | { b: "not-text"; path: string }
  | { b: "save-failed"; path: string; message: string }
  | { b: "run-changed"; path: string; by?: "other-tab" | "upload" | "sample" };
export type BannerName = Banner["b"];
export type BannerOf<K extends BannerName> = Extract<Banner, { b: K }>;
export type Place = "files" | "editor" | "log" | "output";

export type Theme = "system" | "light" | "dark";
export type OutputTab = "log" | "graph" | "data" | "results";
export type PhoneView = "files" | "editor" | "log" | "data" | "results";
export type Layout = "phone" | "desktop";
