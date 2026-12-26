// The engine's state machine: transition(machine, event) gives the machine after the event and the effects the caller
// must perform. Pure; its tables mirror SPEC section 5 (web/CLAUDE.md has the rules).
// biome-ignore-all lint/style/useExportsLast: this file is meant to be read from top to bottom, to learn the machine: states, events, effects, then the transition table in SPEC section 5's order, with each helper beside what it serves

import type {
  Build,
  CrashCause,
  CutKind,
  FailReason,
  ResetKind,
  RunHead,
  RunResult,
  SavedRun,
  Stage,
  StoreCause,
} from "./types.ts";

/** The rc of a run the machine cut (the session was reset: the data in memory is gone), or whose op failed. */
export const RC_RESET = 9998;

// ---- State ----

declare const brand: unique symbol;
/** The number of one asynchronous request. A state holds at most one; an answer presents it. Only mint() makes one. */
export type Ticket = number & { readonly [brand]: true };
const mint = (n: number): Ticket => n as Ticket;
const issue = (m: Machine): Ticket => mint(m.issued + 1);

/** Fixed at load; given once to initial(). */
export interface Env {
  // the snapshot start: the first stage is "download" (a cache read), else "python"
  snapshotStart: boolean;
  canInterrupt: boolean; // SharedArrayBuffer exists; without it Break resets at once
  graceMs: number; // 5000: how long Break waits before the engine is reset
  engineBytes: number | null; // the total shown before the first progress event
  manual: boolean; // ?test=manual: no start until start() is called
}
// Each member is written once, without its ticket: State adds it, and the views' EngineState (app/types.ts) leaves it out.

/** The states that hold a ticket. */
export type TicketedState =
  | { s: "checking-lock" } // the page load: waiting for the engine lock
  | { s: "checking-cache" } // then for the cache check
  | { s: "downloading"; received: number; total: number; t0: number }
  // a restart fetches the build's list; no worker yet
  | { s: "starting-list"; stage: Stage; t0: number; done: Partial<Record<Stage, number>> }
  // done: seconds per finished stage
  | { s: "starting-worker"; stage: Stage; t0: number; done: Partial<Record<Stage, number>> }
  | { s: "ready" }
  | { s: "running"; run: RunHead; t0: number }
  | { s: "breaking"; run: RunHead; t0: number; resetAt: number }
  | { s: "waiting"; run: RunHead; t0: number }
  | { s: "other-tab-taking" }; // a take-over is in progress
/** The states with no request out. */
export type RestingState =
  | { s: "none" } // only with ?test=manual
  | { s: "asking" } // the download prompt is open
  | { s: "declined" }
  | { s: "other-tab-idle" };
/** A start that failed. `detail` is the cause, for a developer: logged to the console, not shown. */
export type FailedState =
  | { s: "failed"; reason: FailReason; detail: string }
  | { s: "failed-twice"; reason: FailReason; detail: string };
/** One member per row of the transition table. */
export type State = (TicketedState & { ticket: Ticket }) | RestingState | FailedState;

export type RowName = State["s"];
/** One member of State, by its tag. */
export type StateOf<R extends RowName> = Extract<State, { s: R }>;

// ---- groups: rows by what they mean (SPEC section 5) ----

// checks each name against RowName, and keeps the literals (so `Grouped` knows which states a group has)
const groups = <const G extends Record<string, readonly RowName[]>>(table: G): G => table;
/** Each group is written here once. The views ask by the same names (app/lib/engine/predicates.ts); test/machine.test.ts
 *  ties each group to what the table does. */
export const GROUPS = groups({
  /** An engine exists: it takes a run, or has one on. The graphics part is fetched for it. */
  engineUp: ["ready", "running", "breaking", "waiting"],
  /** A run is on: running, or Break asked for and not yet over. */
  runOn: ["running", "breaking", "waiting"],
  /** Break was asked for: the countdown, or the reset offered once it ran out. */
  breakAsked: ["breaking", "waiting"],
  /** The engine is on its way: the download, or one of the two stages after it. */
  engineStarting: ["downloading", "starting-list", "starting-worker"],
  /** The start has the engine's files (no download left): "You can edit and upload while it starts". */
  engineLoading: ["starting-list", "starting-worker"],
  /** A worker is there, or on its way, to answer a read (the client queues a call while the worker starts). */
  workerReachable: ["starting-worker", "ready", "running", "breaking", "waiting"],
  /** Another tab holds the engine: the toolbar's run controls keep their place, unseen. */
  otherTab: ["other-tab-idle", "other-tab-taking"],
});
export type GroupName = keyof typeof GROUPS;
/** The names of the states in group G. */
export type Grouped<G extends GroupName> = (typeof GROUPS)[G][number];

/** Whether `st` is in the group. Narrows `st` within its own union: the machine's State, or a view's EngineState. */
export function isIn<G extends GroupName, S extends { s: RowName }>(
  group: G,
  st: S,
): st is Extract<S, { s: Grouped<G> }> {
  const names: readonly RowName[] = GROUPS[group];
  return names.includes(st.s);
}

/** Whether the row of `s` has a cell for an event of this type: the event is valid there. A control that exists to send
 *  an event asks this, rather than spell the states that take it. */
export const accepts = (s: RowName, type: MachineEvent["type"]): boolean => TABLE[s][type] !== undefined;

export interface Machine {
  readonly env: Env;
  readonly state: State;
  // the last ticket issued; a Ticket itself, so it cannot be written as a literal
  readonly issued: Ticket;
  readonly crashes: 0 | 1; // worker crashes since an engine was last ready
}
/** One step: the machine after it, what the caller must do, and whether the event did anything. */
export interface Step {
  machine: Machine;
  effects: Effect[];
  outcome: "taken" | "stale" | "not-valid";
}

// ---- Event ----

/** Why a download or a fetch of the build's list failed. */
export type FetchFailReason = Extract<FailReason, "download" | "updated" | "unknown">;

type Happening =
  // the visitor's actions (no ticket)
  | { type: "start" }
  | { type: "ask" }
  | { type: "decline" }
  | { type: "stop-download" }
  | { type: "reset" }
  | { type: "take-over" }
  | { type: "run"; code: string; head: RunHead }
  | { type: "break" }
  | { type: "keep-waiting" }
  // the engine lock and the cache check
  | { type: "lock-answered"; ticket: Ticket; owned: boolean }
  | { type: "lock-lost" }
  | { type: "cache-checked"; ticket: Ticket; cached: boolean }
  // the download and the build's list
  | { type: "download-progress"; ticket: Ticket; received: number; total: number }
  | { type: "download-done"; ticket: Ticket; build: Build | null }
  | { type: "download-failed"; ticket: Ticket; reason: FetchFailReason; detail: string }
  | { type: "list-checked"; ticket: Ticket; build: Build | null }
  | { type: "list-failed"; ticket: Ticket; reason: FetchFailReason; detail: string }
  // the worker
  | { type: "stage"; ticket: Ticket; stage: Stage }
  // storeFailure: why the worker has no file store
  | { type: "started"; ticket: Ticket; storeFailure?: StoreCause }
  | {
      type: "start-failed";
      ticket: Ticket;
      reason: "no-wasm" | "download" | "memory" | "updated" | "unknown";
      detail: string;
    }
  | {
      type: "crashed";
      ticket: Ticket;
      cause: CrashCause;
      reason: "download" | "memory" | "unknown";
      detail: string;
    }
  // a run's answer, and the Break timer
  | { type: "run-ended"; ticket: Ticket; result: RunResult }
  // saved: of the run's files, all the same
  | { type: "run-failed"; ticket: Ticket; message: string; saved?: SavedRun }
  | { type: "break-timeout"; ticket: Ticket };
/** at: Date.now(), stamped once, where the controller queues the event. */
export type MachineEvent = Happening & { at: number };

/** The events that present a ticket, and those that do not. */
export type TicketedEvent = Extract<Happening, { ticket: Ticket }>;
export type PlainEvent = Exclude<Happening, { ticket: Ticket }>;

// ---- Effect ----

/** Why a worker is ended: what its pending queries reject with (ClientError's kind, and `reason` as its message). */
export type Ending =
  | { kind: "reset"; reset: ResetKind; reason: string }
  | { kind: "stopped" | "failed" | "failed-twice"; reason: string };
/** What the live region says: one of the fixed lines, or a start-up stage. The words are the controller's. */
export type Line = "ready" | "reset" | "download-stopped" | "failed" | "failed-twice" | { stage: Stage };
export type Effect =
  | { do: "take-lock"; ticket: Ticket; steal: boolean }
  | { do: "own-files" }
  | { do: "block-store" }
  | { do: "check-cache"; ticket: Ticket }
  | { do: "start-download"; ticket: Ticket }
  | { do: "abort-download"; ticket: Ticket }
  | { do: "fetch-list"; ticket: Ticket }
  | { do: "forget-download" }
  | { do: "start-worker"; ticket: Ticket; build: Build | null }
  | { do: "end-worker"; ticket: Ticket; ending: Ending }
  | { do: "send-run"; ticket: Ticket; code: string; head: RunHead }
  | { do: "interrupt"; ticket: Ticket }
  | { do: "start-break-timer"; ticket: Ticket; ms: number }
  | { do: "cancel-break-timer" }
  | { do: "end-run"; result: RunResult }
  | { do: "engine-ready" }
  | { do: "engine-gone" }
  | { do: "show-dialog"; dialog: "download" | "other-tab" }
  | { do: "close-dialog"; dialog: "download" | "other-tab"; focusEditor: boolean }
  // run: the run this reset cut
  | { do: "add-reset-banner"; reason: string; kind: ResetKind; cause: CrashCause | null; run: RunHead | null }
  | { do: "add-store-banner"; cause: StoreCause }
  | { do: "say"; line: Line }
  | { do: "warn"; text: string };

export type TicketedEffect = Extract<Effect, { ticket: Ticket }>;

/** The events each effect with a ticket may be answered with; `never`: it is not answered. */
export interface Answers {
  "take-lock": "lock-answered";
  "check-cache": "cache-checked";
  "start-download": "download-progress" | "download-done" | "download-failed";
  "fetch-list": "list-checked" | "list-failed";
  "start-worker": "stage" | "started" | "start-failed" | "crashed";
  "send-run": "run-ended" | "run-failed";
  "start-break-timer": "break-timeout";
  "abort-download": never;
  "end-worker": never;
  interrupt: never;
}

// The compiler checks Answers three ways (RowsOk, EventsOk, NoDuplicates below). Idioms used: `T extends unknown ? ...`
// distributes over a union; `{ [K in keyof X]: ... }[keyof X]` is the union of the values; `[T] extends [U]` does not
// distribute (a bare `never` would).
/** true when A and B are exactly the same type (it tells `any` and unions apart). */
export type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
/** Compiles only for `true`: `Expect<Equal<X, Y>>` is a type assertion. */
export type Expect<T extends true> = T;
/** true for a union of two or more types; `never` for `never`. */
type IsUnion<U, V = U> = U extends unknown ? ([V] extends [U] ? false : true) : never;
type AskedBy<A, T> = { [K in keyof A]: T extends A[K] ? K : never }[keyof A];
type Twice<A> = {
  [T in TicketedEvent["type"]]: IsUnion<AskedBy<A, T>> extends false ? never : T;
}[TicketedEvent["type"]];

/** 1. One row for each effect with a ticket, and no other row. */
export type RowsMatchEffects<A> = Equal<keyof A, TicketedEffect["do"]>;
/** 2. Only events with a ticket, and every one of them. */
export type AnswersMatchEvents<A> = Equal<A[keyof A], TicketedEvent["type"]>;
/** 3. No event under two effects. */
export type NoEventTwice<A> = Equal<Twice<A>, never>;

export type AnswersOk<A> =
  RowsMatchEffects<A> extends true ? (AnswersMatchEvents<A> extends true ? NoEventTwice<A> : false) : false;

export type RowsOk = Expect<RowsMatchEffects<Answers>>;
export type EventsOk = Expect<AnswersMatchEvents<Answers>>;
export type NoDuplicates = Expect<NoEventTwice<Answers>>;

/** The effects that are answered: the keys of Answers whose row is not `never`. */
export type Answered = { [K in keyof Answers]: [Answers[K]] extends [never] ? never : K }[keyof Answers];

/** Omit for each member of a union; plain Omit would keep only the keys all members share. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** Every event with a ticket, without the ticket. */
export type AnyAnswer = DistributiveOmit<TicketedEvent, "ticket">;
/** What the performer of effect K may say: one of K's answers, without the ticket. */
export type Answer<K extends Answered> = Extract<AnyAnswer, { type: Answers[K] }>;
/** What a performer answers through; the controller binds it to the effect's ticket. */
export type Reply<K extends Answered> = (answer: Answer<K>) => void;

// ---- helpers ----

export const lost = (reason: string): string =>
  `session reset: ${reason}. Data in memory is lost; your files are kept.`;

/** What a cut run ends with: a RunResult with no timing, plus `kind` (why) and, when its op failed, what was saved of its
 *  files. */
export const cutResult = (error: string, kind: CutKind, saved?: SavedRun): RunResult => ({
  rc: RC_RESET,
  error,
  error_command: null,
  log: "",
  results: null,
  nobs: 0,
  nvars: 0,
  new_graphs: 0,
  images: [],
  error_line: null,
  graph_commands: [],
  graph_lines: [],
  kind,
  ...saved,
});

/** The ticket this state waits on or uses; null when it has none. */
export function ticketOf(state: State): Ticket | null {
  return "ticket" in state ? state.ticket : null;
}

export function initial(env: Env): Step {
  const first = mint(1); // never zero
  return {
    machine: { env, state: { s: "checking-lock", ticket: first }, issued: first, crashes: 0 },
    effects: [{ do: "take-lock", ticket: first, steal: false }],
    outcome: "taken",
  };
}

// ---- shorthands used by the table ----

type In<R extends RowName> = Machine & { state: StateOf<R> };
export type EventOf<T extends MachineEvent["type"]> = Extract<MachineEvent, { type: T }>;

const step = (machine: Machine, effects: Effect[] = []): Step => ({ machine, effects, outcome: "taken" });
const same = (machine: Machine, outcome: "stale" | "not-valid"): Step => ({ machine, effects: [], outcome });
const firstStage = (env: Env): Stage => (env.snapshotStart ? "download" : "python");

function DOWNLOAD(m: Machine, at: number): Step {
  const next = issue(m);
  return step(
    {
      ...m,
      issued: next,
      state: { s: "downloading", ticket: next, received: 0, total: m.env.engineBytes ?? 0, t0: at },
    },
    [{ do: "start-download", ticket: next }],
  );
}

/** ASK: `asking`, and the download prompt. With no engine, `run` is not valid: "Start engine" sends `ask`. */
const ASK = (m: Machine): Step => step({ ...m, state: { s: "asking" } }, [{ do: "show-dialog", dialog: "download" }]);

const STOP = (m: In<"downloading">): Step =>
  step({ ...m, state: { s: "declined" } }, [
    { do: "abort-download", ticket: m.state.ticket },
    { do: "close-dialog", dialog: "download", focusEditor: false },
    { do: "say", line: "download-stopped" },
  ]);

/** OWN: the engine lock is this tab's. `before`: the effects that come first (a take-over closes its dialog). */
function OWN(m: Machine, before: Effect[]): Step {
  if (m.env.manual) return step({ ...m, state: { s: "none" } }, [...before, { do: "own-files" }]);
  const next = issue(m);
  return step({ ...m, issued: next, state: { s: "checking-cache", ticket: next } }, [
    ...before,
    { do: "own-files" },
    { do: "check-cache", ticket: next },
  ]);
}

/** BREAK: ask the run to stop and start the timer; a page that cannot ask resets at once. */
function BREAK(m: In<"running">, at: number): Step {
  if (!m.env.canInterrupt) {
    return RESET(
      m,
      "break",
      "Break reset the engine, because this page is not cross-origin isolated and cannot ask a run to stop",
      at,
      null,
    );
  }

  const { ticket, run, t0 } = m.state;
  return step({ ...m, state: { s: "breaking", ticket, run, t0, resetAt: at + m.env.graceMs } }, [
    { do: "interrupt", ticket },
    { do: "start-break-timer", ticket, ms: m.env.graceMs },
  ]);
}

/** END(result): the run ended and the worker stays; the result is passed on whatever its rc. */
function END(m: In<Grouped<"runOn">>, result: RunResult): Step {
  const effects: Effect[] = [];
  if (m.state.s === "breaking") effects.push({ do: "cancel-break-timer" });
  effects.push({ do: "end-run", result });
  return step({ ...m, state: { s: "ready", ticket: m.state.ticket } }, effects);
}

/** FAIL: the download, the list or the start failed. The crash count stays. */
function FAIL(m: In<Grouped<"engineStarting">>, reason: FailReason, detail: string): Step {
  const effects: Effect[] = [];
  if (m.state.s === "starting-worker")
    effects.push({ do: "end-worker", ticket: m.state.ticket, ending: { kind: "failed", reason: detail } });
  effects.push(
    { do: "close-dialog", dialog: "download", focusEditor: false },
    { do: "say", line: "failed" },
    { do: "warn", text: `the engine didn't start (${reason}): ${detail}` },
  );
  return step({ ...m, state: { s: "failed", reason, detail } }, effects);
}

/** TWICE: a second crash before a start finished. It is not started again. */
function TWICE(m: In<"starting-worker">, reason: FailReason, cause: string): Step {
  const detail = `the engine's worker failed twice (${cause}); reload the page`;
  const effects: Effect[] = [
    { do: "end-worker", ticket: m.state.ticket, ending: { kind: "failed-twice", reason: detail } },
  ];

  // the start files may be at fault (not for memory or WebAssembly): a reload then downloads them fresh
  if (reason !== "memory" && reason !== "no-wasm") effects.push({ do: "forget-download" });

  effects.push(
    { do: "close-dialog", dialog: "download", focusEditor: false },
    { do: "say", line: "failed-twice" },
    { do: "warn", text: `the engine didn't start (${reason}): ${detail}` },
  );
  return step({ ...m, crashes: 0, state: { s: "failed-twice", reason, detail } }, effects);
}

/** RESET: the worker is ended and a new start begins with the build's list, fetched fresh. A run in progress ends with
 *  rc 9998, as the last effect. The banner and "Engine reset" only when the engine being replaced had been ready. */
function RESET(
  m: In<Grouped<"workerReachable">>,
  kind: ResetKind,
  reason: string,
  at: number,
  cause: CrashCause | null,
): Step {
  const old = m.state;
  const next = issue(m);
  const effects: Effect[] = [];
  if (old.s === "breaking") effects.push({ do: "cancel-break-timer" });

  effects.push(
    { do: "end-worker", ticket: old.ticket, ending: { kind: "reset", reset: kind, reason: lost(reason) } },
    { do: "fetch-list", ticket: next },
  );

  if (isIn("engineUp", old))
    effects.push(
      { do: "add-reset-banner", reason, kind, cause, run: isIn("runOn", old) ? old.run : null },
      { do: "say", line: "reset" },
      { do: "engine-gone" },
    );

  if (isIn("runOn", old)) effects.push({ do: "end-run", result: cutResult(lost(reason), kind) });

  return step(
    {
      ...m,
      issued: next,
      crashes: kind === "crash" ? 1 : 0,
      state: { s: "starting-list", ticket: next, stage: firstStage(m.env), t0: at, done: {} },
    },
    effects,
  );
}

/** LOST: another tab took the engine lock. Whatever this tab was doing ends. */
function LOST(m: In<Exclude<RowName, Grouped<"otherTab">>>): Step {
  const old = m.state;
  const effects: Effect[] = [];

  if (old.s === "downloading") effects.push({ do: "abort-download", ticket: old.ticket });
  if (old.s === "breaking") effects.push({ do: "cancel-break-timer" });
  if (isIn("workerReachable", old)) {
    effects.push({
      do: "end-worker",
      ticket: old.ticket,
      ending: { kind: "stopped", reason: lost("another tab took over") },
    });
  }

  effects.push({ do: "block-store" }, { do: "engine-gone" }, { do: "show-dialog", dialog: "other-tab" });
  if (isIn("runOn", old)) effects.push({ do: "end-run", result: cutResult(lost("another tab took over"), "stopped") });
  return step({ ...m, crashes: 0, state: { s: "other-tab-idle" } }, effects);
}

const crashReason = (e: EventOf<"crashed">): string =>
  ({
    error: `the engine crashed (${e.detail})`,
    storage: "the browser closed the file storage",
    folder: `the engine's version of your files was out of date (${e.detail})`,
  })[e.cause];

// ---- table ----

type Cell<R extends RowName, T extends MachineEvent["type"]> = (m: In<R>, e: EventOf<T>) => Step;
/** An event with no cell in a row is not valid there. */
type Row<R extends RowName> = { [T in MachineEvent["type"]]?: Cell<R, T> };

const TABLE: { [R in RowName]: Row<R> } = {
  "checking-lock": {
    "lock-answered": (m, e) =>
      e.owned
        ? OWN(m, [])
        : step({ ...m, state: { s: "other-tab-idle" } }, [{ do: "show-dialog", dialog: "other-tab" }]),
    "lock-lost": LOST,
  },
  "checking-cache": {
    "lock-lost": LOST,
    "cache-checked": (m, e) => (e.cached ? DOWNLOAD(m, e.at) : ASK(m)),
  },
  none: {
    start: (m, e) => DOWNLOAD(m, e.at),
    ask: ASK,
    "lock-lost": LOST,
  },
  asking: {
    start: (m, e) => DOWNLOAD(m, e.at),
    ask: ASK, // the prompt again, should another dialog have taken its place
    decline: (m) =>
      step({ ...m, state: { s: "declined" } }, [{ do: "close-dialog", dialog: "download", focusEditor: false }]),
    "lock-lost": LOST,
  },
  declined: {
    start: (m, e) => DOWNLOAD(m, e.at),
    ask: ASK,
    "lock-lost": LOST,
  },
  downloading: {
    decline: STOP,
    "stop-download": STOP,
    "lock-lost": LOST,
    "download-progress": (m, e) => step({ ...m, state: { ...m.state, received: e.received, total: e.total } }),
    "download-done": (m, e) => {
      const next = issue(m);
      const stage = firstStage(m.env);

      return step(
        {
          ...m,
          issued: next,
          state: {
            s: "starting-worker",
            ticket: next,
            stage,
            t0: e.at,
            done: { download: (e.at - m.state.t0) / 1000 },
          },
        },
        [
          { do: "start-worker", ticket: next, build: e.build },
          { do: "say", line: { stage } },
        ],
      );
    },
    "download-failed": (m, e) => FAIL(m, e.reason, e.detail),
  },
  "starting-list": {
    "lock-lost": LOST,
    "list-checked": (m, e) =>
      step({ ...m, state: { ...m.state, s: "starting-worker" } }, [
        { do: "start-worker", ticket: m.state.ticket, build: e.build },
      ]),
    "list-failed": (m, e) => FAIL(m, e.reason, e.detail),
  },
  "starting-worker": {
    "lock-lost": LOST,
    stage: (m, e) => {
      const { stage, t0, done } = m.state;

      // a stage seen twice (the snapshot start reads the cache after the download)
      if (e.stage === stage) return step(m);

      // a stage that comes back adds up its time
      return step(
        {
          ...m,
          state: {
            ...m.state,
            stage: e.stage,
            t0: e.at,
            done: { ...done, [stage]: (done[stage] ?? 0) + (e.at - t0) / 1000 },
          },
        },
        [{ do: "say", line: { stage: e.stage } }],
      );
    },
    started: (m, e) => {
      const effects: Effect[] = [
        { do: "close-dialog", dialog: "download", focusEditor: true },
        { do: "say", line: "ready" },
        { do: "engine-ready" },
      ];
      if (e.storeFailure) effects.push({ do: "add-store-banner", cause: e.storeFailure });
      return step({ ...m, crashes: 0, state: { s: "ready", ticket: m.state.ticket } }, effects);
    },
    "start-failed": (m, e) => FAIL(m, e.reason, e.detail),
    crashed: (m, e) =>
      m.crashes === 0 ? RESET(m, "crash", crashReason(e), e.at, e.cause) : TWICE(m, e.reason, e.detail),
  },
  ready: {
    reset: (m, e) => RESET(m, "user", "reset by you", e.at, null),
    "lock-lost": LOST,
    crashed: (m, e) => RESET(m, "crash", crashReason(e), e.at, e.cause),
    run: (m, e) =>
      step({ ...m, state: { s: "running", ticket: m.state.ticket, run: e.head, t0: e.at } }, [
        { do: "send-run", ticket: m.state.ticket, code: e.code, head: e.head },
      ]),
  },
  running: {
    reset: (m, e) => RESET(m, "user", "reset by you", e.at, null),
    "lock-lost": LOST,
    crashed: (m, e) => RESET(m, "crash", crashReason(e), e.at, e.cause),
    break: (m, e) => BREAK(m, e.at),
    "run-ended": (m, e) => END(m, e.result),
    "run-failed": (m, e) => END(m, cutResult(e.message, "run-failed", e.saved)),
  },
  breaking: {
    reset: (m, e) => RESET(m, "user", "reset by you", e.at, null),
    "lock-lost": LOST,
    crashed: (m, e) => RESET(m, "crash", crashReason(e), e.at, e.cause),
    "keep-waiting": (m) =>
      step({ ...m, state: { s: "waiting", ticket: m.state.ticket, run: m.state.run, t0: m.state.t0 } }, [
        { do: "cancel-break-timer" },
      ]),
    "run-ended": (m, e) => END(m, e.result),
    "run-failed": (m, e) => END(m, cutResult(e.message, "run-failed", e.saved)),
    "break-timeout": (m, e) => RESET(m, "break", "the code did not stop at Break", e.at, null),
  },
  waiting: {
    reset: (m, e) => RESET(m, "user", "reset by you", e.at, null),
    "lock-lost": LOST,
    crashed: (m, e) => RESET(m, "crash", crashReason(e), e.at, e.cause),
    "run-ended": (m, e) => END(m, e.result),
    "run-failed": (m, e) => END(m, cutResult(e.message, "run-failed", e.saved)),
  },
  failed: {
    start: (m, e) => DOWNLOAD(m, e.at),
    "lock-lost": LOST,
  },
  "failed-twice": {
    "lock-lost": LOST,
  },
  "other-tab-idle": {
    // "Start engine" here goes into the take-over dialog, never to a start: the visitor chooses there
    ask: (m) => step(m, [{ do: "show-dialog", dialog: "other-tab" }]),
    "take-over": (m) => {
      const next = issue(m);
      return step({ ...m, issued: next, state: { s: "other-tab-taking", ticket: next } }, [
        { do: "take-lock", ticket: next, steal: true },
      ]);
    },
  },
  "other-tab-taking": {
    "lock-answered": (m, e) =>
      e.owned
        ? OWN(m, [{ do: "close-dialog", dialog: "other-tab", focusEditor: false }])
        : step({ ...m, state: { s: "other-tab-idle" } }),
    // the take-over is cancelled: its answer is then stale
    "lock-lost": (m) => step({ ...m, state: { s: "other-tab-idle" } }),
  },
};

/** An event that changes nothing says why in `outcome`: "stale" (its ticket is not the state's) or "not-valid". */
export function transition(m: Machine, e: MachineEvent): Step {
  if ("ticket" in e && e.ticket !== ticketOf(m.state)) return same(m, "stale");
  const cell = TABLE[m.state.s][e.type] as Cell<RowName, MachineEvent["type"]> | undefined;
  return cell ? cell(m, e) : same(m, "not-valid");
}
