// The engine's state machine: one pure function, transition(machine, event), that returns the next machine and the
// effects for the caller to perform. The machine never acts, waits or reads a clock itself. Work goes out as an effect
// and its answer comes back as an event, so every rule about the engine is here, and a test can play any order of
// events.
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

export const RC_RESET = 9998;

// ---- State ----

declare const brand: unique symbol;
/**
 * The number of one request. The state holds the ticket of the request it depends on, and every answer carries its own,
 * so an answer that comes too late (from a stopped download, or a worker that was replaced) is recognised and dropped.
 * The brand keeps other files from making one.
 */
export type Ticket = number & { readonly [brand]: true };
const mint = (n: number): Ticket => n as Ticket;
const issue = (m: Machine): Ticket => mint(m.issued + 1);

export interface Env {
  snapshotStart: boolean;
  canInterrupt: boolean; // false without SharedArrayBuffer
  graceMs: number; // from Break until the engine is reset
  engineBytes: number | null; // the download's size, until its first progress event
  manual: boolean; // ?test=manual: no start until a test asks
}

/** The states with a request out, or a worker. */
export type TicketedState =
  | { s: "checking-lock" } // one browser tab at a time owns the engine
  | { s: "checking-cache" }
  | { s: "downloading"; received: number; total: number; t0: number }
  // a restart asks which build the site has now; `done`: seconds per finished stage
  | { s: "starting-list"; stage: Stage; t0: number; done: Partial<Record<Stage, number>> }
  | { s: "starting-worker"; stage: Stage; t0: number; done: Partial<Record<Stage, number>> }
  | { s: "ready" }
  | { s: "running"; run: RunHead; t0: number }
  | { s: "breaking"; run: RunHead; t0: number; resetAt: number } // Break was asked for, with a deadline
  | { s: "waiting"; run: RunHead; t0: number } // Break was asked for, and the visitor chose to wait
  | { s: "other-tab-taking" };
/** The states that wait only for the visitor. */
export type RestingState =
  | { s: "none" } // only with ?test=manual
  | { s: "asking" } // the download prompt is open
  | { s: "declined" }
  | { s: "other-tab-idle" }; // another browser tab owns the engine
/** `detail` is for a developer: it goes to the console, never to the visitor. */
export type FailedState =
  | { s: "failed"; reason: FailReason; detail: string }
  | { s: "failed-twice"; reason: FailReason; detail: string };
export type State = (TicketedState & { ticket: Ticket }) | RestingState | FailedState;

export type RowName = State["s"];
/** The full state behind a name: `StateOf<"running">` has a `run`. */
export type StateOf<R extends RowName> = Extract<State, { s: R }>;

// ---- groups: rows by what they mean (SPEC section 5) ----

// checks the names, and keeps them as literals for `Grouped`
const groups = <const G extends Record<string, readonly RowName[]>>(table: G): G => table;
/**
 * States by what they mean: code asks `isIn("runOn", state)` rather than list the states, so a new state is placed
 * once.
 */
export const GROUPS = groups({
  engineUp: ["ready", "running", "breaking", "waiting"],
  runOn: ["running", "breaking", "waiting"],
  breakAsked: ["breaking", "waiting"],
  engineStarting: ["downloading", "starting-list", "starting-worker"],
  engineLoading: ["starting-list", "starting-worker"], // nothing left to download
  // a call made during the start waits its turn
  workerReachable: ["starting-worker", "ready", "running", "breaking", "waiting"],
  otherTab: ["other-tab-idle", "other-tab-taking"],
});
export type GroupName = keyof typeof GROUPS;
export type Grouped<G extends GroupName> = (typeof GROUPS)[G][number];

export function isIn<G extends GroupName, S extends { s: RowName }>(
  group: G,
  st: S,
): st is Extract<S, { s: Grouped<G> }> {
  const names: readonly RowName[] = GROUPS[group];
  return names.includes(st.s);
}

export const accepts = (s: RowName, type: MachineEvent["type"]): boolean => TABLE[s][type] !== undefined;

export interface Machine {
  readonly env: Env;
  readonly state: State;
  readonly issued: Ticket;
  readonly crashes: 0 | 1; // since an engine was last ready
}
export interface Step {
  machine: Machine;
  effects: Effect[];
  // stale: a late answer; not-valid: the state has no cell for the event
  outcome: "taken" | "stale" | "not-valid";
}

// ---- Event ----

export type FetchFailReason = Extract<FailReason, "download" | "updated" | "unknown">;

type Happening =
  // the visitor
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
  // the download, and the build's list on a restart
  | { type: "download-progress"; ticket: Ticket; received: number; total: number }
  | { type: "download-done"; ticket: Ticket; build: Build | null }
  | { type: "download-failed"; ticket: Ticket; reason: FetchFailReason; detail: string }
  | { type: "list-checked"; ticket: Ticket; build: Build | null }
  | { type: "list-failed"; ticket: Ticket; reason: FetchFailReason; detail: string }
  // the worker
  | { type: "stage"; ticket: Ticket; stage: Stage }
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
  // a run: an error in the visitor's code is a `run-ended`; `run-failed` is the engine failing to run it
  | { type: "run-ended"; ticket: Ticket; result: RunResult }
  | { type: "run-failed"; ticket: Ticket; message: string; saved?: SavedRun }
  | { type: "break-timeout"; ticket: Ticket };
/** `at` is Date.now(): the machine has no clock, so each event brings the time. */
export type MachineEvent = Happening & { at: number };

export type TicketedEvent = Extract<Happening, { ticket: Ticket }>;
export type PlainEvent = Exclude<Happening, { ticket: Ticket }>;

// ---- Effect ----

/** What the ended worker's unanswered calls reject with. */
export type Ending =
  | { kind: "reset"; reset: ResetKind; reason: string }
  | { kind: "stopped" | "failed" | "failed-twice"; reason: string };
/** What a screen reader is told; the controller has the words. */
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
  | { do: "add-reset-banner"; reason: string; kind: ResetKind; cause: CrashCause | null; run: RunHead | null }
  | { do: "add-store-banner"; cause: StoreCause }
  | { do: "say"; line: Line }
  | { do: "warn"; text: string };

export type TicketedEffect = Extract<Effect, { ticket: Ticket }>;

/**
 * Which events may answer each effect that carries a ticket (`never`: it is not answered). An interface cannot demand
 * that its rows match two unions, so the types below check it.
 */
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

// ---- compile-time checks on Answers ----
// Nothing uses the results. An `Expect<...>` whose check is not `true` is a type error, so a mistake in the table above
// stops the build. They look unused, but deleting one removes its check.

// Whether A and B are the same type. The odd shape is deliberate: plain `extends` both ways would call `any` equal to
// everything.
export type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
export type Expect<T extends true> = T;
// `U extends unknown` takes a union one member at a time; the brackets in `[V] extends [U]` stop that
type IsUnion<U, V = U> = U extends unknown ? ([V] extends [U] ? false : true) : never;
// the effects whose row lists event T
type AskedBy<A, T> = { [K in keyof A]: T extends A[K] ? K : never }[keyof A];
// the events listed under two effects or more; `never` when all is well
type Twice<A> = {
  [T in TicketedEvent["type"]]: IsUnion<AskedBy<A, T>> extends false ? never : T;
}[TicketedEvent["type"]];

export type RowsMatchEffects<A> = Equal<keyof A, TicketedEffect["do"]>;
export type AnswersMatchEvents<A> = Equal<A[keyof A], TicketedEvent["type"]>;
export type NoEventTwice<A> = Equal<Twice<A>, never>;

// all three at once, for the tests, which feed it tables with mistakes in them
export type AnswersOk<A> =
  RowsMatchEffects<A> extends true ? (AnswersMatchEvents<A> extends true ? NoEventTwice<A> : false) : false;

// the three checks themselves
export type RowsOk = Expect<RowsMatchEffects<Answers>>;
export type EventsOk = Expect<AnswersMatchEvents<Answers>>;
export type NoDuplicates = Expect<NoEventTwice<Answers>>;

// The mapped type gives each answered effect its own name and the others `never`. Indexing it by every key then collects
// the names into a union, where `never` drops out.
export type Answered = { [K in keyof Answers]: [Answers[K]] extends [never] ? never : K }[keyof Answers];

// plain Omit keeps only the keys that every member of a union has
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type AnyAnswer = DistributiveOmit<TicketedEvent, "ticket">;
/** What may be said in answer to effect K: `Answer<"check-cache">` is a `cache-checked` without its ticket. */
export type Answer<K extends Answered> = Extract<AnyAnswer, { type: Answers[K] }>;
/** The controller binds this to the effect's ticket, so what performs an effect never handles one. */
export type Reply<K extends Answered> = (answer: Answer<K>) => void;

// ---- helpers ----

export const lost = (reason: string): string =>
  `session reset: ${reason}. Data in memory is lost; your files are kept.`;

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

export function ticketOf(state: State): Ticket | null {
  return "ticket" in state ? state.ticket : null;
}

export function initial(env: Env): Step {
  const first = mint(1);
  return {
    machine: { env, state: { s: "checking-lock", ticket: first }, issued: first, crashes: 0 },
    effects: [{ do: "take-lock", ticket: first, steal: false }],
    outcome: "taken",
  };
}

// ---- what the table's cells do; those that several cells share are in capitals ----

/** The machine while it is in state R, so a cell can read that state's own fields. */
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

const ASK = (m: Machine): Step => step({ ...m, state: { s: "asking" } }, [{ do: "show-dialog", dialog: "download" }]);

const STOP = (m: In<"downloading">): Step =>
  step({ ...m, state: { s: "declined" } }, [
    { do: "abort-download", ticket: m.state.ticket },
    { do: "close-dialog", dialog: "download", focusEditor: false },
    { do: "say", line: "download-stopped" },
  ]);

/** This tab has the engine lock. */
function OWN(m: Machine, before: Effect[]): Step {
  if (m.env.manual) return step({ ...m, state: { s: "none" } }, [...before, { do: "own-files" }]);
  const next = issue(m);
  return step({ ...m, issued: next, state: { s: "checking-cache", ticket: next } }, [
    ...before,
    { do: "own-files" },
    { do: "check-cache", ticket: next },
  ]);
}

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

function END(m: In<Grouped<"runOn">>, result: RunResult): Step {
  const effects: Effect[] = [];
  if (m.state.s === "breaking") effects.push({ do: "cancel-break-timer" });
  effects.push({ do: "end-run", result });
  return step({ ...m, state: { s: "ready", ticket: m.state.ticket } }, effects);
}

function FAIL(m: In<Grouped<"engineStarting">>, reason: FailReason, detail: string): Step {
  const effects: Effect[] = [];
  if (m.state.s === "starting-worker") {
    effects.push({ do: "end-worker", ticket: m.state.ticket, ending: { kind: "failed", reason: detail } });
  }
  effects.push(
    { do: "close-dialog", dialog: "download", focusEditor: false },
    { do: "say", line: "failed" },
    { do: "warn", text: `the engine didn't start (${reason}): ${detail}` },
  );
  return step({ ...m, state: { s: "failed", reason, detail } }, effects);
}

/** A second crash before the engine was ready: another try would likely crash too, and so on without end. */
function TWICE(m: In<"starting-worker">, reason: FailReason, cause: string): Step {
  const detail = `the engine's worker failed twice (${cause}); reload the page`;
  const effects: Effect[] = [
    { do: "end-worker", ticket: m.state.ticket, ending: { kind: "failed-twice", reason: detail } },
  ];

  // the downloaded files may be the cause, so a reload fetches them again
  if (reason !== "memory" && reason !== "no-wasm") effects.push({ do: "forget-download" });

  effects.push(
    { do: "close-dialog", dialog: "download", focusEditor: false },
    { do: "say", line: "failed-twice" },
    { do: "warn", text: `the engine didn't start (${reason}): ${detail}` },
  );
  return step({ ...m, crashes: 0, state: { s: "failed-twice", reason, detail } }, effects);
}

/** Replaces the worker, which is the only way to stop Python that does not answer. Data in memory is lost. */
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

  // an engine that was never ready had nothing to lose, so the visitor is not told
  if (isIn("engineUp", old)) {
    effects.push(
      { do: "add-reset-banner", reason, kind, cause, run: isIn("runOn", old) ? old.run : null },
      { do: "say", line: "reset" },
      { do: "engine-gone" },
    );
  }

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

/** Another tab took the engine lock. */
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

// Typed by row and column: the cell at running / run-ended gets a running machine and a run-ended event.
type Cell<R extends RowName, T extends MachineEvent["type"]> = (m: In<R>, e: EventOf<T>) => Step;
type Row<R extends RowName> = { [T in MachineEvent["type"]]?: Cell<R, T> };

/**
 * The machine itself: a row per state, a cell per event the state takes. With no cell, the event is not valid there.
 */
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
    ask: ASK, // again, as another dialog may have replaced the prompt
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

      // the cached files are read under the stage the download had
      if (e.stage === stage) return step(m);

      // a stage may come back, so its times add up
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
    "lock-lost": (m) => step({ ...m, state: { s: "other-tab-idle" } }),
  },
};

export function transition(m: Machine, e: MachineEvent): Step {
  // checked once, before any cell, so no cell ever sees a late answer
  if ("ticket" in e && e.ticket !== ticketOf(m.state)) return same(m, "stale");
  // the table proves each cell fits its row and column, but TypeScript cannot follow that through two lookups at once
  const cell = TABLE[m.state.s][e.type] as Cell<RowName, MachineEvent["type"]> | undefined;
  return cell ? cell(m, e) : same(m, "not-valid");
}
