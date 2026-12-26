// The engine's state machine (src/engine/machine.ts), alone: no controller, no transport, no clock. The table (every
// state by every event: a new state or event fails `npm run check` until its cells are written), the properties over
// it, the race scenarios, and the lines that must not compile (`@ts-expect-error`).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { EngineState } from "#app/types.ts";
import type { Build, CrashCause, CutKind, FailReason, ResetKind, RunHead, RunResult, Stage } from "#engine/types.ts";

import type {
  Answered,
  Answers,
  AnswersOk,
  AnyAnswer,
  Effect,
  Env,
  Expect,
  GroupName,
  Machine,
  MachineEvent,
  PlainEvent,
  Reply,
  RowName,
  State,
  StateOf,
  Step,
  Ticket,
  TicketedEffect,
} from "#engine/machine.ts";
import { accepts, cutResult, GROUPS, initial, isIn, lost, RC_RESET, ticketOf, transition } from "#engine/machine.ts";

type EventType = MachineEvent["type"];
/** What a test feeds: a visitor's event or `lock-lost`, or an answer without its ticket. */
type Feed = PlainEvent | AnyAnswer;
/** One step that was made: the machine before, the event, and what transition() gave. */
type Moved = { before: Machine; event: MachineEvent; step: Step };
/** A machine reached from initial() by events, with how it got there. `clock`: the time of the last event. */
type Path = { m: Machine; clock: number; first: Step; trail: Moved[] };
/** T with every ticket as its number: expected values written as plain data. */
type Plain<T> = T extends Ticket ? number : T extends object ? { [K in keyof T]: Plain<T[K]> } : T;

const ENV: Env = { snapshotStart: true, canInterrupt: true, graceMs: 5000, engineBytes: 48_000_000, manual: false };
const HEAD: RunHead = { kind: "file", path: "a.do", fresh_locals: true };
const RUN = { type: "run", code: "display 1", head: HEAD } as const;
const BUILD: Build = {
  built: 777,
  files: {
    snapshot: { name: "heap.bin", raw: 40_000, size: 10_000 },
    bundle: { name: "bundle.bin", raw: 900, size: 300 },
  },
};
const CRASH = { type: "crashed", cause: "error", reason: "unknown", detail: "boom" } as const;
const result = (rc: number): RunResult => ({
  rc,
  error: rc ? "it failed" : null,
  error_command: null,
  log: ". display 1\n1\n",
  results: {
    runId: 1,
    e: { scalars: {}, macros: {}, matrices: {} },
    r: { scalars: {}, macros: {}, matrices: {} },
    e_changed: false,
    r_changed: false,
  },
  nobs: 3,
  nvars: 1,
  new_graphs: 0,
  images: [],
  error_line: null,
  graph_commands: [],
  graph_lines: [],
});

// What the machine makes itself, written out here a second time.
const SENTENCE = (reason: string) => `session reset: ${reason}. Data in memory is lost; your files are kept.`;
const CUT = (error: string, kind: CutKind): RunResult => ({
  rc: 9998,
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
});
const NO_ISOLATION =
  "Break reset the engine, because this page is not cross-origin isolated and cannot ask a run to stop";

// ---- reaching a machine by events ----

/** The effect each answer answers: Answers, the other way round. The type makes it complete and exact. */
const ASKED_BY: { [K in Answered as Answers[K]]: K } = {
  "lock-answered": "take-lock",
  "cache-checked": "check-cache",
  "download-progress": "start-download",
  "download-done": "start-download",
  "download-failed": "start-download",
  "list-checked": "fetch-list",
  "list-failed": "fetch-list",
  stage: "start-worker",
  started: "start-worker",
  "start-failed": "start-worker",
  crashed: "start-worker",
  "run-ended": "send-run",
  "run-failed": "send-run",
  "break-timeout": "start-break-timer",
};
const isAnswer = (f: Feed): f is AnyAnswer => f.type in ASKED_BY;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }

  return value;
}

/** transition(), as every test calls it: the machine and the event are frozen first, and the call is made twice. */
function pure(m: Machine, e: MachineEvent): Step {
  deepFreeze(m);
  deepFreeze(e);

  const step = transition(m, e);
  assert.deepEqual(transition(m, e), step, `${m.state.s} x ${e.type}: the same call twice gives the same step`);
  return step;
}

const begin = (env: Partial<Env> = {}): Path => {
  const first = initial({ ...ENV, ...env });
  return { m: first.machine, clock: 0, first, trail: [] };
};
const stepsOf = (at: Path): Step[] => [at.first, ...at.trail.map((t) => t.step)];

/** The ticket of the latest effect `effect` on this path: what its performer's reply is bound to. */
function asked(at: Path, effect: Answered): Ticket {
  for (const step of stepsOf(at).reverse())
    for (const e of step.effects) if ("ticket" in e && e.do === effect) return e.ticket;
  throw new Error(`no ${effect} on this path`);
}
/** The ticket numbered `n` on this path, copied from the effect that carried it. */
function numbered(at: Path, n: number): Ticket {
  for (const step of stepsOf(at)) for (const e of step.effects) if ("ticket" in e && e.ticket === n) return e.ticket;
  throw new Error(`no ticket ${n} on this path`);
}

/** `f` as an event at `at`: an answer gets its effect's ticket (or `ticket`), and each event comes 1000 ms after the
 *  last. */
function eventAt(at: Path, f: Feed, o: { ticket?: Ticket; at?: number } = {}): MachineEvent {
  const time = o.at ?? at.clock + 1000;
  return isAnswer(f) ? { ...f, ticket: o.ticket ?? asked(at, ASKED_BY[f.type]), at: time } : { ...f, at: time };
}
function feed(at: Path, f: Feed, o: { ticket?: Ticket; at?: number } = {}): Path {
  const event = eventAt(at, f, o);
  const step = pure(at.m, event);
  return { m: step.machine, clock: event.at, first: at.first, trail: [...at.trail, { before: at.m, event, step }] };
}
/** feed(), for an event that must be taken. */
function go(at: Path, f: Feed, o: { ticket?: Ticket; at?: number } = {}): Path {
  const next = feed(at, f, o);
  assert.equal(next.trail.at(-1)!.step.outcome, "taken", `${at.m.state.s} x ${f.type}`);
  return next;
}

type Options = { env?: Partial<Env>; crashed?: boolean };
/** The machine in row `name`, by the shortest path: a normal load for most. `crashed`: with the crash count at 1 (it
 *  survives a failed start and "Try again"): the starting rows after a crash, and the rows reached by the events after
 *  it. */
function row(name: RowName, o: Options = {}): Path {
  const at = reach(name, o);
  assert.equal(at.m.state.s, name, `the path to ${name}`);
  if (o.crashed) assert.equal(at.m.crashes, 1, `the path to ${name} with the crash count at 1`);
  return at;
}
function reach(name: RowName, o: Options): Path {
  const plain = { ...o, crashed: false };
  switch (name) {
    case "checking-lock":
      return begin(o.env);
    case "checking-cache":
      return go(row("checking-lock", o), { type: "lock-answered", owned: true });
    case "none":
      return go(begin({ ...o.env, manual: true }), { type: "lock-answered", owned: true });
    case "asking":
      return o.crashed
        ? go(row("declined", o), { type: "ask" })
        : go(row("checking-cache", o), { type: "cache-checked", cached: false });
    case "declined":
      return o.crashed
        ? go(row("downloading", o), { type: "stop-download" })
        : go(row("asking", plain), { type: "decline" });
    case "downloading":
      return o.crashed
        ? go(row("failed", o), { type: "start" })
        : go(row("checking-cache", o), { type: "cache-checked", cached: true });
    case "starting-list":
      return o.crashed ? go(row("ready", { ...o, crashed: false }), CRASH) : go(row("ready", o), { type: "reset" });
    case "starting-worker":
      return o.crashed
        ? go(row("starting-list", o), { type: "list-checked", build: BUILD })
        : go(row("downloading", o), { type: "download-done", build: o.env?.snapshotStart === false ? null : BUILD });
    case "ready":
      return go(row("starting-worker", plain), { type: "started" });
    case "running":
      return go(row("ready", o), RUN);
    case "breaking":
      return go(row("running", o), { type: "break" });
    case "waiting":
      return go(row("breaking", o), { type: "keep-waiting" });
    case "failed":
      return o.crashed
        ? go(row("starting-worker", o), {
            type: "start-failed",
            reason: "unknown",
            detail: "mount failed",
          })
        : go(row("downloading", o), { type: "download-failed", reason: "download", detail: "a file did not arrive" });
    case "failed-twice":
      return go(row("starting-worker", { ...o, crashed: true }), CRASH);
    case "other-tab-idle":
      return go(row("checking-lock", o), { type: "lock-answered", owned: false });
    case "other-tab-taking":
      return go(row("other-tab-idle", o), { type: "take-over" });
  }
}

/** The member of State the machine is in, when it is one of `rows`. */
function inRow<R extends RowName>(m: Machine, ...rows: R[]): StateOf<R> {
  assert.ok((rows as RowName[]).includes(m.state.s), `${m.state.s} is not one of ${rows.join(", ")}`);
  return m.state as StateOf<R>;
}

// ---- the table: GRID names each cell, CELLS says what a named cell does ----

const ROWS = [
  "checking-lock",
  "checking-cache",
  "none",
  "asking",
  "declined",
  "downloading",
  "starting-list",
  "starting-worker",
  "ready",
  "running",
  "breaking",
  "waiting",
  "failed",
  "failed-twice",
  "other-tab-idle",
  "other-tab-taking",
] as const satisfies readonly RowName[];
/** Fails the check if ROWS is not every row. */
export type RowsChecked = Expect<[RowName] extends [(typeof ROWS)[number]] ? true : false>;

/** What a cell must give: the new state, every effect in order, the crash count (unchanged unless named), and whether
 *  it issues a ticket. */
type Want = { state: State; effects: Effect[]; crashes?: 0 | 1; issues?: true };
/** What a cell's expectation is given: the machine before, the event's time, and the ticket the step issued, if any. */
type Ctx = { old: Machine; at: number; issued: Ticket };
/** One form of a cell: where it starts, what is fed, what must come out, and anything else to check on the step. */
type Variant = {
  name: string;
  from: Path;
  feed: Feed;
  want: (c: Ctx) => Want;
  also?: (step: Step, event: MachineEvent) => void;
};

const firstStage = (m: Machine): Stage => (m.env.snapshotStart ? "download" : "python");
const closeDownload = (focusEditor = false): Effect => ({ do: "close-dialog", dialog: "download", focusEditor });
const warned = (reason: FailReason, detail: string): Effect => ({
  do: "warn",
  text: `the engine didn't start (${reason}): ${detail}`,
});

const wantDownload = ({ old, at, issued }: Ctx): Want => ({
  issues: true,
  state: { s: "downloading", ticket: issued, received: 0, total: old.env.engineBytes ?? 0, t0: at },
  effects: [{ do: "start-download", ticket: issued }],
});
const wantAsk = (): Want => ({
  state: { s: "asking" },
  effects: [{ do: "show-dialog", dialog: "download" }],
});
const wantOwn =
  (before: Effect[]) =>
  ({ old, issued }: Ctx): Want =>
    old.env.manual
      ? { state: { s: "none" }, effects: [...before, { do: "own-files" }] }
      : {
          issues: true,
          state: { s: "checking-cache", ticket: issued },
          effects: [...before, { do: "own-files" }, { do: "check-cache", ticket: issued }],
        };

/** The effects of RESET, by the row it leaves, in order. */
const RESET_DOES: Record<"starting-worker" | "ready" | "running" | "breaking" | "waiting", Effect["do"][]> = {
  "starting-worker": ["end-worker", "fetch-list"],
  ready: ["end-worker", "fetch-list", "add-reset-banner", "say", "engine-gone"],
  running: ["end-worker", "fetch-list", "add-reset-banner", "say", "engine-gone", "end-run"],
  breaking: ["cancel-break-timer", "end-worker", "fetch-list", "add-reset-banner", "say", "engine-gone", "end-run"],
  waiting: ["end-worker", "fetch-list", "add-reset-banner", "say", "engine-gone", "end-run"],
};
const wantReset =
  (kind: ResetKind, reason: string, cause: CrashCause | null = null) =>
  ({ old, at, issued }: Ctx): Want => {
    const was = inRow(old, "starting-worker", "ready", "running", "breaking", "waiting");

    const all: Partial<Record<Effect["do"], Effect>> = {
      "cancel-break-timer": { do: "cancel-break-timer" },
      "end-worker": {
        do: "end-worker",
        ticket: was.ticket,
        ending: { kind: "reset", reset: kind, reason: SENTENCE(reason) },
      },
      "fetch-list": { do: "fetch-list", ticket: issued },
      "add-reset-banner": { do: "add-reset-banner", reason, kind, cause, run: "run" in was ? was.run : null },
      say: { do: "say", line: "reset" },
      "engine-gone": { do: "engine-gone" },
      "end-run": { do: "end-run", result: CUT(SENTENCE(reason), kind) },
    };

    return {
      issues: true,
      crashes: kind === "crash" ? 1 : 0,
      state: { s: "starting-list", ticket: issued, stage: firstStage(old), t0: at, done: {} },
      effects: RESET_DOES[was.s].map((name) => all[name]!),
    };
  };

/** The effects of LOST, by the row it leaves, in order. */
const LOST_DOES: Record<Exclude<RowName, "other-tab-idle" | "other-tab-taking">, Effect["do"][]> = {
  "checking-lock": ["block-store", "engine-gone", "show-dialog"],
  "checking-cache": ["block-store", "engine-gone", "show-dialog"],
  none: ["block-store", "engine-gone", "show-dialog"],
  asking: ["block-store", "engine-gone", "show-dialog"],
  declined: ["block-store", "engine-gone", "show-dialog"],
  downloading: ["abort-download", "block-store", "engine-gone", "show-dialog"],
  "starting-list": ["block-store", "engine-gone", "show-dialog"],
  "starting-worker": ["end-worker", "block-store", "engine-gone", "show-dialog"],
  ready: ["end-worker", "block-store", "engine-gone", "show-dialog"],
  running: ["end-worker", "block-store", "engine-gone", "show-dialog", "end-run"],
  breaking: ["cancel-break-timer", "end-worker", "block-store", "engine-gone", "show-dialog", "end-run"],
  waiting: ["end-worker", "block-store", "engine-gone", "show-dialog", "end-run"],
  failed: ["block-store", "engine-gone", "show-dialog"],
  "failed-twice": ["block-store", "engine-gone", "show-dialog"],
};
const wantLost = ({ old }: Ctx): Want => {
  const was = old.state;
  const held = ticketOf(was);

  const all: Partial<Record<Effect["do"], Effect>> = {
    "abort-download": held === null ? undefined : { do: "abort-download", ticket: held },
    "cancel-break-timer": { do: "cancel-break-timer" },
    "end-worker":
      held === null
        ? undefined
        : { do: "end-worker", ticket: held, ending: { kind: "stopped", reason: SENTENCE("another tab took over") } },
    "block-store": { do: "block-store" },
    "engine-gone": { do: "engine-gone" },
    "show-dialog": { do: "show-dialog", dialog: "other-tab" },
    "end-run": { do: "end-run", result: CUT(SENTENCE("another tab took over"), "stopped") },
  };

  return {
    crashes: 0,
    state: { s: "other-tab-idle" },
    effects: LOST_DOES[inRow(old, ...(Object.keys(LOST_DOES) as (keyof typeof LOST_DOES)[])).s].map(
      (name) => all[name]!,
    ),
  };
};

const wantFail =
  (reason: FailReason, detail: string) =>
  ({ old }: Ctx): Want => ({
    state: { s: "failed", reason, detail },
    effects: [
      ...(old.state.s === "starting-worker"
        ? [{ do: "end-worker", ticket: old.state.ticket, ending: { kind: "failed", reason: detail } } as const]
        : []),
      closeDownload(),
      { do: "say", line: "failed" },
      warned(reason, detail),
    ],
  });

const wantEnd =
  (ended: RunResult) =>
  ({ old }: Ctx): Want => {
    const was = inRow(old, "running", "breaking", "waiting");

    return {
      state: { s: "ready", ticket: was.ticket },
      effects: [
        ...(was.s === "breaking" ? [{ do: "cancel-break-timer" } as const] : []),
        { do: "end-run", result: ended },
      ],
    };
  };

// The crash count survives a failed start and "Try again". These rows can be reached with it at 1 (`none`, the page
// load and the other-tab rows cannot: losing the lock sets it back to 0), and a cell that does not name the count must
// leave it.
const CAN_HAVE_CRASHED = new Set<RowName>([
  "asking",
  "declined",
  "downloading",
  "starting-list",
  "starting-worker",
  "failed",
]);
const KEPT = "after a crash: the count stays 1";
/** `variant`, for a row that can have the crash count at 1. */
const afterCrash = (r: RowName, variant: () => Variant): Variant[] => (CAN_HAVE_CRASHED.has(r) ? [variant()] : []);
/** With the crash count at 0 and at 1. */
const VARIETIES = [{ crashed: false }, { crashed: true }];

/** The cells that do something, by the name GRID gives them. `r`: the row; `t`: the event's type. */
const CELLS = {
  OWN: (r) => [
    { name: "owned", from: row(r), feed: { type: "lock-answered", owned: true }, want: wantOwn([]) },
    {
      name: "owned, manual mode",
      from: row(r, { env: { manual: true } }),
      feed: { type: "lock-answered", owned: true },
      want: wantOwn([]),
    },
    {
      name: "not owned",
      from: row(r),
      feed: { type: "lock-answered", owned: false },
      want: () => ({ state: { s: "other-tab-idle" }, effects: [{ do: "show-dialog", dialog: "other-tab" }] }),
    },
  ],
  TAKEN: (r) => {
    const close: Effect = { do: "close-dialog", dialog: "other-tab", focusEditor: false };
    return [
      { name: "owned", from: row(r), feed: { type: "lock-answered", owned: true }, want: wantOwn([close]) },
      {
        name: "owned, manual mode",
        from: row(r, { env: { manual: true } }),
        feed: { type: "lock-answered", owned: true },
        want: wantOwn([close]),
      },
      {
        name: "not owned",
        from: row(r),
        feed: { type: "lock-answered", owned: false },
        want: () => ({ state: { s: "other-tab-idle" }, effects: [] }),
      },
    ];
  },
  UNTAKEN: (r) => [
    {
      name: "",
      from: row(r),
      feed: { type: "lock-lost" },
      want: () => ({ state: { s: "other-tab-idle" }, effects: [] }),
    },
  ],
  LOST: (r) => [
    { name: "", from: row(r), feed: { type: "lock-lost" }, want: wantLost },
    ...(CAN_HAVE_CRASHED.has(r)
      ? [
          {
            name: "the crash count goes back to 0",
            from: row(r, { crashed: true }),
            feed: { type: "lock-lost" } as const,
            want: wantLost,
          },
        ]
      : []),
  ],
  CACHE: (r) => [
    { name: "cached", from: row(r), feed: { type: "cache-checked", cached: true }, want: wantDownload },
    { name: "not cached", from: row(r), feed: { type: "cache-checked", cached: false }, want: wantAsk },
  ],
  DOWNLOAD: (r) => [
    { name: "", from: row(r), feed: { type: "start" }, want: wantDownload },
    {
      name: "no size in the page: the total starts at 0",
      from: row(r, { env: { engineBytes: null } }),
      feed: { type: "start" },
      want: wantDownload,
    },
    ...afterCrash(r, () => ({
      name: KEPT,
      from: row(r, { crashed: true }),
      feed: { type: "start" },
      want: wantDownload,
    })),
  ],
  // "Start engine" with no engine (none, declined), and in `asking` the prompt again
  ASK: (r) => [
    { name: "", from: row(r), feed: { type: "ask" }, want: wantAsk },
    ...afterCrash(r, () => ({
      name: KEPT,
      from: row(r, { crashed: true }),
      feed: { type: "ask" },
      want: wantAsk,
    })),
  ],
  // "Start engine" while another tab has the engine: the take-over dialog again, and nothing else (no lock is taken)
  "ASK(take-over)": (r) => [
    {
      name: "the take-over dialog; the state stays, and no ticket is issued",
      from: row(r),
      feed: { type: "ask" },
      want: (): Want => ({ state: { s: "other-tab-idle" }, effects: [{ do: "show-dialog", dialog: "other-tab" }] }),
    },
  ],
  "NOT-NOW": (r) =>
    VARIETIES.map(({ crashed }) => ({
      name: crashed ? KEPT : "",
      from: row(r, { crashed }),
      feed: { type: "decline" } as const,
      want: (): Want => ({ state: { s: "declined" }, effects: [closeDownload()] }),
    })),
  STOP: (r, t) =>
    VARIETIES.map(({ crashed }) => ({
      name: crashed ? KEPT : "",
      from: row(r, { crashed }),
      feed: { type: t === "decline" ? "decline" : "stop-download" } as const,
      want: ({ old }: Ctx): Want => ({
        state: { s: "declined" },
        effects: [
          { do: "abort-download", ticket: inRow(old, "downloading").ticket },
          closeDownload(),
          { do: "say", line: "download-stopped" },
        ],
      }),
    })),
  "RESET(user)": (r) => [{ name: "", from: row(r), feed: { type: "reset" }, want: wantReset("user", "reset by you") }],
  "TAKE-OVER": (r) => [
    {
      name: "",
      from: row(r),
      feed: { type: "take-over" },
      want: ({ issued }) => ({
        issues: true,
        state: { s: "other-tab-taking", ticket: issued },
        effects: [{ do: "take-lock", ticket: issued, steal: true }],
      }),
    },
  ],
  PROGRESS: (r) =>
    VARIETIES.map(({ crashed }) => ({
      name: crashed ? KEPT : "",
      from: row(r, { crashed }),
      feed: { type: "download-progress", received: 1_200_000, total: 47_000_000 } as const,
      want: ({ old }: Ctx): Want => ({
        state: { ...inRow(old, "downloading"), received: 1_200_000, total: 47_000_000 },
        effects: [],
      }),
    })),
  DONE: (r) =>
    [
      { name: "", o: {} },
      { name: "the normal start: no list, and the first stage is python", o: { env: { snapshotStart: false } } },
      { name: KEPT, o: { crashed: true } },
    ].map(({ name, o }: { name: string; o: Options }) => {
      const build = o.env?.snapshotStart === false ? null : BUILD;

      return {
        name,
        from: row(r, o),
        feed: { type: "download-done", build } as const,
        want: ({ old, at, issued }: Ctx): Want => {
          const was = inRow(old, "downloading");
          const stage = firstStage(old);

          return {
            issues: true,
            state: {
              s: "starting-worker",
              ticket: issued,
              stage,
              t0: at,
              done: { download: (at - was.t0) / 1000 },
            },
            effects: [
              { do: "start-worker", ticket: issued, build },
              { do: "say", line: { stage } },
            ],
          };
        },
      };
    }),
  "FAIL(download)": (r) =>
    (
      [
        { reason: "download", o: {} },
        { reason: "updated", o: {} },
        { reason: "unknown", o: {} },
        { reason: "download", o: { crashed: true } },
        { reason: "updated", o: { crashed: true } },
      ] as const
    ).map(({ reason, o }: { reason: "download" | "updated" | "unknown"; o: Options }) => ({
      name: `${reason}${o.crashed ? `; ${KEPT}` : ""}`,
      from: row(r, o),
      feed: { type: "download-failed", reason, detail: "the list is of another build" } as const,
      want: wantFail(reason, "the list is of another build"),
    })),
  LISTED: (r) =>
    [
      { name: "", o: {}, build: BUILD },
      { name: "the crash count is kept", o: { crashed: true }, build: BUILD },
      { name: "the normal start: no list", o: { env: { snapshotStart: false } }, build: null },
    ].map(({ name, o, build }: { name: string; o: Options; build: Build | null }) => ({
      name,
      from: row(r, o),
      feed: { type: "list-checked", build } as const,
      want: ({ old }: Ctx): Want => {
        const was = inRow(old, "starting-list");
        return {
          state: { ...was, s: "starting-worker" },
          effects: [{ do: "start-worker", ticket: was.ticket, build }],
        };
      },
    })),
  "FAIL(list)": (r) =>
    (["download", "updated", "unknown"] as const).map((reason) => ({
      name: reason,
      from: row(r, { crashed: reason === "unknown" }),
      feed: { type: "list-failed", reason, detail: "the list did not arrive" } as const,
      want: wantFail(reason, "the list did not arrive"),
    })),
  STAGE: (r) => {
    const start = row(r);
    const unpack = go(start, { type: "stage", stage: "unpack" }, { at: start.clock + 700 });

    return [
      {
        name: "the same stage: no change, no effects",
        from: start,
        feed: { type: "stage", stage: firstStage(start.m) },
        want: ({ old }) => ({ state: old.state, effects: [] }),
        also: (step, event) => assert.equal(step.machine, pure(start.m, event).machine),
      },
      {
        name: "another stage: the old one's seconds are added to what it had (the download's)",
        from: start,
        feed: { type: "stage", stage: "unpack" },
        want: ({ old, at }) => {
          const was = inRow(old, "starting-worker");
          assert.ok(was.done.download! > 0, "the path has the download's time");

          return {
            state: { ...was, stage: "unpack", t0: at, done: { download: was.done.download! + (at - was.t0) / 1000 } },
            effects: [{ do: "say", line: { stage: "unpack" } }],
          };
        },
      },
      {
        name: "a stage with no time yet",
        from: unpack,
        feed: { type: "stage", stage: "python" },
        want: ({ old, at }) => {
          const was = inRow(old, "starting-worker");
          return {
            state: { ...was, stage: "python", t0: at, done: { ...was.done, unpack: (at - was.t0) / 1000 } },
            effects: [{ do: "say", line: { stage: "python" } }],
          };
        },
      },
    ];
  },
  STARTED: (r) => {
    const up: Effect[] = [closeDownload(true), { do: "say", line: "ready" }, { do: "engine-ready" }];
    const ready = ({ old }: Ctx): Want => ({
      crashes: 0,
      state: { s: "ready", ticket: inRow(old, "starting-worker").ticket },
      effects: up,
    });

    return [
      { name: "ready, and nothing runs", from: row(r), feed: { type: "started" }, want: ready },
      {
        name: "after a crash: the count goes back to 0",
        from: row(r, { crashed: true }),
        feed: { type: "started" },
        want: ready,
      },
      {
        name: "the worker could not open the file store: ready, with the store-failed banner",
        from: row(r),
        feed: { type: "started", storeFailure: "open" },
        want: (c) => ({ ...ready(c), effects: [...up, { do: "add-store-banner", cause: "open" }] }),
      },
      {
        name: "the worker could not copy the files into its folder: ready, with the store-failed banner of that cause",
        from: row(r),
        feed: { type: "started", storeFailure: "copy" },
        want: (c) => ({ ...ready(c), effects: [...up, { do: "add-store-banner", cause: "copy" }] }),
      },
    ];
  },
  "FAIL(start)": (r) =>
    (["no-wasm", "download", "memory", "updated", "unknown"] as const).map((reason) => ({
      name: reason === "unknown" ? "unknown, after a crash: the count stays 1" : reason,
      from: row(r, { crashed: reason === "unknown" }),
      feed: { type: "start-failed", reason, detail: "mount failed" } as const,
      want: (c: Ctx): Want => ({ ...wantFail(reason, "mount failed")(c), crashes: reason === "unknown" ? 1 : 0 }),
    })),
  "CRASHED(starting)": (r) => {
    const twice = (reason: "download" | "memory" | "unknown", cause: "error" | "storage" | "folder"): Variant => {
      const what = { error: "boom", storage: "the browser closed the file storage", folder: "ENOTDIR" }[cause];
      const detail = `the engine's worker failed twice (${what}); reload the page`;

      return {
        name: `the second crash, ${reason}, ${cause}`,
        from: row(r, { crashed: true }),
        feed: { type: "crashed", cause, reason, detail: what },
        want: ({ old }) => ({
          crashes: 0,
          state: { s: "failed-twice", reason, detail },
          effects: [
            {
              do: "end-worker",
              ticket: inRow(old, "starting-worker").ticket,
              ending: { kind: "failed-twice", reason: detail },
            },
            ...(reason === "memory" ? [] : [{ do: "forget-download" } as const]),
            closeDownload(),
            { do: "say", line: "failed-twice" },
            warned(reason, detail),
          ],
        }),
      };
    };

    return [
      {
        name: "the first crash",
        from: row(r),
        feed: CRASH,
        want: wantReset("crash", "the engine crashed (boom)", "error"),
      },
      {
        name: "the first crash: the file storage",
        from: row(r),
        feed: { type: "crashed", cause: "storage", reason: "unknown", detail: "the browser closed the file storage" },
        want: wantReset("crash", "the browser closed the file storage", "storage"),
      },
      {
        name: "the first crash: the engine's folder",
        from: row(r),
        feed: { type: "crashed", cause: "folder", reason: "unknown", detail: "ENOTDIR" },
        want: wantReset("crash", "the engine's version of your files was out of date (ENOTDIR)", "folder"),
      },
      twice("memory", "error"),
      twice("unknown", "error"),
      twice("download", "error"),
      twice("unknown", "storage"),
      twice("unknown", "folder"),
    ];
  },
  "RESET(crash)": (r) => [
    {
      name: "the worker's error",
      from: row(r),
      feed: { type: "crashed", cause: "error", reason: "memory", detail: "out of memory" },
      want: wantReset("crash", "the engine crashed (out of memory)", "error"),
    },
    {
      name: "the file storage",
      from: row(r),
      feed: { type: "crashed", cause: "storage", reason: "unknown", detail: "the browser closed the file storage" },
      want: wantReset("crash", "the browser closed the file storage", "storage"),
    },
    {
      name: "the engine's folder",
      from: row(r),
      feed: { type: "crashed", cause: "folder", reason: "unknown", detail: "ENOTDIR" },
      want: wantReset("crash", "the engine's version of your files was out of date (ENOTDIR)", "folder"),
    },
  ],
  RUN: (r) => [
    {
      name: "",
      from: row(r),
      feed: RUN,
      want: ({ old, at }) => {
        const { ticket } = inRow(old, "ready");
        return {
          state: { s: "running", ticket, run: HEAD, t0: at },
          effects: [{ do: "send-run", ticket, code: RUN.code, head: HEAD }],
        };
      },
    },
  ],
  BREAK: (r) => [
    {
      name: "the page can ask the run to stop",
      from: row(r),
      feed: { type: "break" },
      want: ({ old, at }) => {
        const { ticket, run, t0 } = inRow(old, "running");
        return {
          state: { s: "breaking", ticket, run, t0, resetAt: at + 5000 },
          effects: [
            { do: "interrupt", ticket },
            { do: "start-break-timer", ticket, ms: 5000 },
          ],
        };
      },
    },
    {
      name: "another grace time",
      from: row(r, { env: { graceMs: 200 } }),
      feed: { type: "break" },
      want: ({ old, at }) => {
        const { ticket, run, t0 } = inRow(old, "running");
        return {
          state: { s: "breaking", ticket, run, t0, resetAt: at + 200 },
          effects: [
            { do: "interrupt", ticket },
            { do: "start-break-timer", ticket, ms: 200 },
          ],
        };
      },
    },
    {
      name: "no SharedArrayBuffer: a reset at once",
      from: row(r, { env: { canInterrupt: false } }),
      feed: { type: "break" },
      want: wantReset("break", NO_ISOLATION),
    },
  ],
  "KEEP-WAITING": (r) => [
    {
      name: "",
      from: row(r),
      feed: { type: "keep-waiting" },
      want: ({ old }) => {
        const { ticket, run, t0 } = inRow(old, "breaking");
        return { state: { s: "waiting", ticket, run, t0 }, effects: [{ do: "cancel-break-timer" }] };
      },
    },
  ],
  "END(result)": (r) =>
    [0, 1, 111].map((rc) => {
      const ended = result(rc);
      return {
        name: `rc ${rc}: the result is passed on as it is`,
        from: row(r),
        feed: { type: "run-ended", result: ended } as const,
        want: wantEnd(ended),
        also: (step: Step) => {
          const last = step.effects.at(-1)!;
          assert.ok(last.do === "end-run" && last.result === ended, "the same object, not a copy and not rewritten");
          assert.equal(ended.rc, rc);
        },
      };
    }),
  "END(run-failed)": (r) => [
    {
      name: "",
      from: row(r),
      feed: { type: "run-failed", message: "no memory for the result" },
      want: wantEnd(CUT("no memory for the result", "run-failed")),
    },
    {
      name: "with what was saved of its files",
      from: row(r),
      feed: { type: "run-failed", message: "x", saved: { files: [], skipped: ["d/a"], store_error: "b (no room)" } },
      want: wantEnd({ ...CUT("x", "run-failed"), files: [], skipped: ["d/a"], store_error: "b (no room)" }),
    },
  ],
  "RESET(break)": (r) => [
    {
      name: "",
      from: row(r),
      feed: { type: "break-timeout" },
      want: wantReset("break", "the code did not stop at Break"),
    },
  ],
} satisfies Record<string, (r: RowName, t: EventType) => Variant[]>;

type CellName = keyof typeof CELLS | "·" | "STALE";
const _ = "·";
const X = "STALE";

// A. The visitor's engine actions
const A: Record<RowName, Record<"start" | "ask" | "decline" | "stop-download" | "reset" | "take-over", CellName>> = {
  "checking-lock": { start: _, ask: _, decline: _, "stop-download": _, reset: _, "take-over": _ },
  "checking-cache": { start: _, ask: _, decline: _, "stop-download": _, reset: _, "take-over": _ },
  none: { start: "DOWNLOAD", ask: "ASK", decline: _, "stop-download": _, reset: _, "take-over": _ },
  asking: { start: "DOWNLOAD", ask: "ASK", decline: "NOT-NOW", "stop-download": _, reset: _, "take-over": _ },
  declined: { start: "DOWNLOAD", ask: "ASK", decline: _, "stop-download": _, reset: _, "take-over": _ },
  downloading: { start: _, ask: _, decline: "STOP", "stop-download": "STOP", reset: _, "take-over": _ },
  "starting-list": { start: _, ask: _, decline: _, "stop-download": _, reset: _, "take-over": _ },
  "starting-worker": { start: _, ask: _, decline: _, "stop-download": _, reset: _, "take-over": _ },
  ready: { start: _, ask: _, decline: _, "stop-download": _, reset: "RESET(user)", "take-over": _ },
  running: { start: _, ask: _, decline: _, "stop-download": _, reset: "RESET(user)", "take-over": _ },
  breaking: { start: _, ask: _, decline: _, "stop-download": _, reset: "RESET(user)", "take-over": _ },
  waiting: { start: _, ask: _, decline: _, "stop-download": _, reset: "RESET(user)", "take-over": _ },
  failed: { start: "DOWNLOAD", ask: _, decline: _, "stop-download": _, reset: _, "take-over": _ },
  "failed-twice": { start: _, ask: _, decline: _, "stop-download": _, reset: _, "take-over": _ },
  "other-tab-idle": {
    start: _,
    ask: "ASK(take-over)",
    decline: _,
    "stop-download": _,
    reset: _,
    "take-over": "TAKE-OVER",
  },
  "other-tab-taking": { start: _, ask: _, decline: _, "stop-download": _, reset: _, "take-over": _ },
};
// B. Engine lock and cache check
const B: Record<RowName, Record<"lock-answered" | "lock-lost" | "cache-checked", CellName>> = {
  "checking-lock": { "lock-answered": "OWN", "lock-lost": "LOST", "cache-checked": _ },
  "checking-cache": { "lock-answered": _, "lock-lost": "LOST", "cache-checked": "CACHE" },
  none: { "lock-answered": X, "lock-lost": "LOST", "cache-checked": X },
  asking: { "lock-answered": X, "lock-lost": "LOST", "cache-checked": X },
  declined: { "lock-answered": X, "lock-lost": "LOST", "cache-checked": X },
  downloading: { "lock-answered": _, "lock-lost": "LOST", "cache-checked": _ },
  "starting-list": { "lock-answered": _, "lock-lost": "LOST", "cache-checked": _ },
  "starting-worker": { "lock-answered": _, "lock-lost": "LOST", "cache-checked": _ },
  ready: { "lock-answered": _, "lock-lost": "LOST", "cache-checked": _ },
  running: { "lock-answered": _, "lock-lost": "LOST", "cache-checked": _ },
  breaking: { "lock-answered": _, "lock-lost": "LOST", "cache-checked": _ },
  waiting: { "lock-answered": _, "lock-lost": "LOST", "cache-checked": _ },
  failed: { "lock-answered": X, "lock-lost": "LOST", "cache-checked": X },
  "failed-twice": { "lock-answered": X, "lock-lost": "LOST", "cache-checked": X },
  "other-tab-idle": { "lock-answered": X, "lock-lost": _, "cache-checked": X },
  "other-tab-taking": { "lock-answered": "TAKEN", "lock-lost": "UNTAKEN", "cache-checked": _ },
};
// C. Download and the build's list
const C: Record<
  RowName,
  Record<"download-progress" | "download-done" | "download-failed" | "list-checked" | "list-failed", CellName>
> = {
  "checking-lock": {
    "download-progress": _,
    "download-done": _,
    "download-failed": _,
    "list-checked": _,
    "list-failed": _,
  },
  "checking-cache": {
    "download-progress": _,
    "download-done": _,
    "download-failed": _,
    "list-checked": _,
    "list-failed": _,
  },
  none: { "download-progress": X, "download-done": X, "download-failed": X, "list-checked": X, "list-failed": X },
  asking: { "download-progress": X, "download-done": X, "download-failed": X, "list-checked": X, "list-failed": X },
  declined: { "download-progress": X, "download-done": X, "download-failed": X, "list-checked": X, "list-failed": X },
  downloading: {
    "download-progress": "PROGRESS",
    "download-done": "DONE",
    "download-failed": "FAIL(download)",
    "list-checked": _,
    "list-failed": _,
  },
  "starting-list": {
    "download-progress": _,
    "download-done": _,
    "download-failed": _,
    "list-checked": "LISTED",
    "list-failed": "FAIL(list)",
  },
  "starting-worker": {
    "download-progress": _,
    "download-done": _,
    "download-failed": _,
    "list-checked": _,
    "list-failed": _,
  },
  ready: { "download-progress": _, "download-done": _, "download-failed": _, "list-checked": _, "list-failed": _ },
  running: { "download-progress": _, "download-done": _, "download-failed": _, "list-checked": _, "list-failed": _ },
  breaking: { "download-progress": _, "download-done": _, "download-failed": _, "list-checked": _, "list-failed": _ },
  waiting: { "download-progress": _, "download-done": _, "download-failed": _, "list-checked": _, "list-failed": _ },
  failed: { "download-progress": X, "download-done": X, "download-failed": X, "list-checked": X, "list-failed": X },
  "failed-twice": {
    "download-progress": X,
    "download-done": X,
    "download-failed": X,
    "list-checked": X,
    "list-failed": X,
  },
  "other-tab-idle": {
    "download-progress": X,
    "download-done": X,
    "download-failed": X,
    "list-checked": X,
    "list-failed": X,
  },
  "other-tab-taking": {
    "download-progress": _,
    "download-done": _,
    "download-failed": _,
    "list-checked": _,
    "list-failed": _,
  },
};
// D. Worker start and crash
const D: Record<RowName, Record<"stage" | "started" | "start-failed" | "crashed", CellName>> = {
  "checking-lock": { stage: _, started: _, "start-failed": _, crashed: _ },
  "checking-cache": { stage: _, started: _, "start-failed": _, crashed: _ },
  none: { stage: X, started: X, "start-failed": X, crashed: X },
  asking: { stage: X, started: X, "start-failed": X, crashed: X },
  declined: { stage: X, started: X, "start-failed": X, crashed: X },
  downloading: { stage: _, started: _, "start-failed": _, crashed: _ },
  "starting-list": { stage: _, started: _, "start-failed": _, crashed: _ },
  "starting-worker": {
    stage: "STAGE",
    started: "STARTED",
    "start-failed": "FAIL(start)",
    crashed: "CRASHED(starting)",
  },
  ready: { stage: _, started: _, "start-failed": _, crashed: "RESET(crash)" },
  running: { stage: _, started: _, "start-failed": _, crashed: "RESET(crash)" },
  breaking: { stage: _, started: _, "start-failed": _, crashed: "RESET(crash)" },
  waiting: { stage: _, started: _, "start-failed": _, crashed: "RESET(crash)" },
  failed: { stage: X, started: X, "start-failed": X, crashed: X },
  "failed-twice": { stage: X, started: X, "start-failed": X, crashed: X },
  "other-tab-idle": { stage: X, started: X, "start-failed": X, crashed: X },
  "other-tab-taking": { stage: _, started: _, "start-failed": _, crashed: _ },
};
// E. Runs
const E: Record<
  RowName,
  Record<"run" | "break" | "keep-waiting" | "run-ended" | "run-failed" | "break-timeout", CellName>
> = {
  "checking-lock": { run: _, break: _, "keep-waiting": _, "run-ended": _, "run-failed": _, "break-timeout": _ },
  "checking-cache": { run: _, break: _, "keep-waiting": _, "run-ended": _, "run-failed": _, "break-timeout": _ },
  none: { run: _, break: _, "keep-waiting": _, "run-ended": X, "run-failed": X, "break-timeout": X },
  asking: { run: _, break: _, "keep-waiting": _, "run-ended": X, "run-failed": X, "break-timeout": X },
  declined: { run: _, break: _, "keep-waiting": _, "run-ended": X, "run-failed": X, "break-timeout": X },
  downloading: { run: _, break: _, "keep-waiting": _, "run-ended": _, "run-failed": _, "break-timeout": _ },
  "starting-list": { run: _, break: _, "keep-waiting": _, "run-ended": _, "run-failed": _, "break-timeout": _ },
  "starting-worker": { run: _, break: _, "keep-waiting": _, "run-ended": _, "run-failed": _, "break-timeout": _ },
  ready: { run: "RUN", break: _, "keep-waiting": _, "run-ended": _, "run-failed": _, "break-timeout": _ },
  running: {
    run: _,
    break: "BREAK",
    "keep-waiting": _,
    "run-ended": "END(result)",
    "run-failed": "END(run-failed)",
    "break-timeout": _,
  },
  breaking: {
    run: _,
    break: _,
    "keep-waiting": "KEEP-WAITING",
    "run-ended": "END(result)",
    "run-failed": "END(run-failed)",
    "break-timeout": "RESET(break)",
  },
  waiting: {
    run: _,
    break: _,
    "keep-waiting": _,
    "run-ended": "END(result)",
    "run-failed": "END(run-failed)",
    "break-timeout": _,
  },
  failed: { run: _, break: _, "keep-waiting": _, "run-ended": X, "run-failed": X, "break-timeout": X },
  "failed-twice": { run: _, break: _, "keep-waiting": _, "run-ended": X, "run-failed": X, "break-timeout": X },
  "other-tab-idle": { run: _, break: _, "keep-waiting": _, "run-ended": X, "run-failed": X, "break-timeout": X },
  "other-tab-taking": { run: _, break: _, "keep-waiting": _, "run-ended": _, "run-failed": _, "break-timeout": _ },
};
/** The five tables side by side: every row has a cell for every event, or this does not compile. */
const gridRow = (r: RowName): Record<EventType, CellName> => ({ ...A[r], ...B[r], ...C[r], ...D[r], ...E[r] });
const TYPES = Object.keys(gridRow("none")) as EventType[];

/** A payload for each event, for the cells where it changes nothing. */
const SAMPLE: { [T in EventType]: Extract<Feed, { type: T }> } = {
  start: { type: "start" },
  ask: { type: "ask" },
  decline: { type: "decline" },
  "stop-download": { type: "stop-download" },
  reset: { type: "reset" },
  "take-over": { type: "take-over" },
  run: RUN,
  break: { type: "break" },
  "keep-waiting": { type: "keep-waiting" },
  "lock-answered": { type: "lock-answered", owned: true },
  "lock-lost": { type: "lock-lost" },
  "cache-checked": { type: "cache-checked", cached: true },
  "download-progress": { type: "download-progress", received: 1, total: 2 },
  "download-done": { type: "download-done", build: BUILD },
  "download-failed": { type: "download-failed", reason: "download", detail: "x" },
  "list-checked": { type: "list-checked", build: BUILD },
  "list-failed": { type: "list-failed", reason: "download", detail: "x" },
  stage: { type: "stage", stage: "files" },
  started: { type: "started" },
  "start-failed": { type: "start-failed", reason: "unknown", detail: "x" },
  crashed: CRASH,
  "run-ended": { type: "run-ended", result: result(0) },
  "run-failed": { type: "run-failed", message: "x" },
  "break-timeout": { type: "break-timeout" },
};

/** A ticket the row's state does not hold: an earlier one on the same path (the lock request's, the first), or, in
 *  `checking-lock`, where no earlier one exists, one from a second machine driven further. A state that holds none is
 *  given the last one issued. */
function staleTicket(r: RowName, here: Path): Ticket {
  if (ticketOf(here.m.state) === null) return here.m.issued;
  return r === "checking-lock" ? row("checking-cache").m.issued : here.first.machine.issued;
}

/** One call of transition() and what must come of it. */
type Case = {
  row: RowName;
  type: EventType;
  name: string;
  from: Path;
  event: MachineEvent;
  want: "stale" | "not-valid" | ((c: Ctx) => Want);
  also?: (step: Step, event: MachineEvent) => void;
};

function casesOf(r: RowName, t: EventType): Case[] {
  const cell = gridRow(r)[t];
  const here = row(r);
  const held = ticketOf(here.m.state);
  const answer = t in ASKED_BY;

  const made = (
    name: string,
    from: Path,
    f: Feed,
    ticket: Ticket | null,
    want: Case["want"],
    also?: Case["also"],
  ): Case => ({
    row: r,
    type: t,
    name,
    from,
    event: eventAt(from, f, ticket === null ? {} : { ticket }),
    want,
    also,
  });

  if (cell === "STALE") {
    assert.ok(answer && held === null, `${r} x ${t}: STALE is for an event with a ticket in a state that holds none`);
    return [made("", here, SAMPLE[t], staleTicket(r, here), "stale")];
  }

  if (cell === "·") {
    if (!answer) return [made("", here, SAMPLE[t], null, "not-valid")];
    assert.ok(held !== null, `${r} x ${t}: a state that holds no ticket drops every event with one (STALE)`);
    return [
      made("with the state's ticket", here, SAMPLE[t], held, "not-valid"),
      made("with another ticket", here, SAMPLE[t], staleTicket(r, here), "stale"),
    ];
  }

  const variants: Variant[] = CELLS[cell](r, t);
  const cases = variants.map((v) =>
    made(v.name, v.from, v.feed, answer ? ticketOf(v.from.m.state) : null, v.want, v.also),
  );

  // the guard runs first: the same event with a ticket that is not the state's changes nothing
  if (answer) cases.push(made("with another ticket", here, variants[0].feed, staleTicket(r, here), "stale"));
  return cases;
}
const CASES: Case[] = ROWS.flatMap((r) => TYPES.flatMap((t) => casesOf(r, t)));
const label = (c: Case) => `${c.row} x ${c.type}${c.name ? ` (${c.name})` : ""}`;

test("the table: every row by every event, 16 by 24, with every variant of the cells that depend on a payload or on the machine", () => {
  assert.deepEqual([ROWS.length, TYPES.length, new Set(TYPES).size], [16, 24, 24]);

  for (const c of CASES) {
    const old = c.from.m;
    const step = pure(old, c.event);
    const what = label(c);

    if (typeof c.want === "string") {
      assert.equal(step.outcome, c.want, what);
      assert.equal(step.machine, old, `${what}: the machine itself, unchanged`);
      assert.deepEqual(step.effects, [], what);
      continue;
    }

    assert.equal(step.outcome, "taken", what);

    const want = c.want({ old, at: c.event.at, issued: step.machine.issued });
    assert.deepEqual(step.machine.state, want.state, `${what}: the state`);
    assert.deepEqual(step.effects, want.effects, `${what}: the effects, in order`);
    assert.equal(step.machine.crashes, want.crashes ?? old.crashes, `${what}: the crash count`);
    assert.equal(
      step.machine.issued,
      want.issues ? old.issued + 1 : old.issued,
      `${what}: ${want.issues ? "one new ticket" : "no new ticket"}`,
    );
    assert.equal(step.machine.env, old.env, `${what}: the environment`);
    c.also?.(step, c.event);
  }
});

test("the table's cells: every named cell is used, a state with no ticket has STALE under every event with one, and the others have none", () => {
  const used = new Set(ROWS.flatMap((r) => Object.values(gridRow(r))));
  for (const name of Object.keys(CELLS)) assert.ok(used.has(name as CellName), `${name} is in no cell`);

  for (const r of ROWS) {
    const held = ticketOf(row(r).m.state) !== null;
    assert.equal(held, !["none", "asking", "declined", "failed", "failed-twice", "other-tab-idle"].includes(r), r);
    for (const t of TYPES) assert.equal(gridRow(r)[t] === "STALE", !held && t in ASKED_BY, `${r} x ${t}`);
  }

  assert.equal(TYPES.filter((t) => t in ASKED_BY).length, 14, "fourteen events present a ticket");
});

test("accepts() is what transition() does: a state takes an event when some form of it is taken there", () => {
  for (const r of ROWS)
    for (const t of TYPES) {
      const outcomes = CASES.filter((c) => c.row === r && c.type === t).map((c) => pure(c.from.m, c.event).outcome);
      assert.equal(accepts(r, t), outcomes.includes("taken"), `${r} x ${t}`);
    }
});

test("each group of states is what the table does with them", () => {
  const taking = (...types: EventType[]) => ROWS.filter((r) => types.some((t) => accepts(r, t)));
  const blocksStore = (r: RowName) =>
    CASES.filter((c) => c.row === r && c.type === "lock-lost").some((c) =>
      pure(c.from.m, c.event).effects.some((e) => e.do === "block-store"),
    );

  // a Record: a group added to GROUPS does not compile until it is tied to the table here
  const want: Record<GroupName, RowName[]> = {
    engineUp: taking("run", "run-ended"),
    runOn: taking("run-ended"),
    breakAsked: taking("run-ended").filter((r) => !accepts(r, "break")),
    engineStarting: taking("download-failed", "list-failed", "start-failed"),
    engineLoading: taking("list-failed", "start-failed"),
    workerReachable: taking("crashed"),
    // losing the lock blocks nothing: the store is blocked already
    otherTab: ROWS.filter((r) => !blocksStore(r)),
  };

  for (const [group, rows] of Object.entries(want) as [GroupName, RowName[]][])
    assert.deepEqual(
      ROWS.filter((r) => isIn(group, { s: r })),
      rows,
      group,
    );
});

// The matrix as transition() gives it: each cell is "·", "STALE", or the states the event leads to.
function matrix(): Record<RowName, Record<EventType, string>> {
  const cell = (r: RowName, t: EventType) => {
    const steps = CASES.filter((c) => c.row === r && c.type === t && c.name !== "with another ticket").map((c) =>
      pure(c.from.m, c.event),
    );
    if (steps.every((s) => s.outcome !== "taken")) return steps[0].outcome === "stale" ? "STALE" : "·";
    return [...new Set(steps.map((s) => s.machine.state.s))].join(" | ");
  };

  return Object.fromEntries(ROWS.map((r) => [r, Object.fromEntries(TYPES.map((t) => [t, cell(r, t)]))])) as Record<
    RowName,
    Record<EventType, string>
  >;
}

test("the matrix built from transition() has the grid's cells: not valid, stale, or the states the event leads to", () => {
  const fromCode = matrix();

  for (const r of ROWS) {
    for (const t of TYPES) {
      const name = gridRow(r)[t];
      if (name === "·" || name === "STALE") assert.equal(fromCode[r][t], name, `${r} x ${t}`);
      else assert.match(fromCode[r][t], /^[a-z-]+( \| [a-z-]+)*$/, `${r} x ${t}`);
    }
  }

  // a few cells, written out
  assert.equal(fromCode["checking-lock"]["lock-answered"], "checking-cache | none | other-tab-idle");
  assert.equal(fromCode["starting-worker"].crashed, "starting-list | failed-twice");
  assert.equal(fromCode.running.break, "breaking | starting-list");
  assert.equal(fromCode.breaking["run-ended"], "ready");
  assert.equal(fromCode["starting-worker"].started, "ready");

  // with no engine a run is not valid: "Start engine" is the event `ask`
  assert.equal(fromCode.declined.run, "·");
  assert.equal(fromCode.declined.ask, "asking");
  assert.equal(fromCode["other-tab-idle"].ask, "other-tab-idle");
});

// ---- SPEC section 5's transition matrix ----
// docs/design/SPEC.md section 5 holds the matrix as five Markdown tables, one per group of events. A cell is `·` (the
// event is not valid), `STALE` (an event with a ticket, in a state that holds none) or the states it can lead to,
// separated by ", ". `PRINT_SPEC_MATRIX=1 node --test test/machine.test.ts` prints the tables from matrix(); the test
// compares them.
const SPEC_GROUPS: [string, EventType[]][] = [
  ["A. The visitor's engine actions", Object.keys(A.none) as EventType[]],
  ["B. Engine lock and cache check", Object.keys(B.none) as EventType[]],
  ["C. Download and the build's list", Object.keys(C.none) as EventType[]],
  ["D. Worker start and crash", Object.keys(D.none) as EventType[]],
  ["E. Runs", Object.keys(E.none) as EventType[]],
];
/** The five tables, as SPEC section 5 has them. */
function specTables(): string {
  const fromCode = matrix();
  return SPEC_GROUPS.map(([title, types]) =>
    [
      `**${title}**`,
      "",
      `| State | ${types.map((t) => `\`${t}\``).join(" | ")} |`,
      `|---|${types.map(() => "---").join("|")}|`,
      ...ROWS.map((r) => `| \`${r}\` | ${types.map((t) => fromCode[r][t].replaceAll(" | ", ", ")).join(" | ")} |`),
    ].join("\n"),
  ).join("\n\n");
}
/** The cells of SPEC section 5's matrix, "state x event" -> the cell's text; a cell given twice is listed in
 *  `twice`. */
function specMatrix(): { cells: Map<string, string>; twice: string[] } {
  const text = readFileSync(fileURLToPath(new URL("../../docs/design/SPEC.md", import.meta.url)), "utf8");
  const section = text.slice(text.indexOf("\n## 5. "), text.indexOf("\n## 6. "));
  const at = section.indexOf("\n### Transition matrix");
  assert.ok(at >= 0, 'SPEC section 5 has no "### Transition matrix"');

  const cells = new Map<string, string>();
  const twice: string[] = [];
  let events: string[] | null = null;

  for (const line of section
    .slice(at + 1)
    .split("\n")
    .slice(1)) {
    if (!line.startsWith("|")) {
      events = null;
      continue;
    }

    const parts = line
      .split("|")
      .slice(1, -1)
      .map((c) => c.trim().replaceAll("`", ""));
    if (parts[0] === "State") {
      events = parts.slice(1);
      continue;
    }

    if (!events || parts[0].startsWith("---")) continue;
    assert.equal(
      parts.length,
      events.length + 1,
      `SPEC section 5, matrix row "${parts[0]}": ${parts.length - 1} cells for ${events.length} events`,
    );
    events.forEach((t, i) => {
      const key = `${parts[0]} x ${t}`;
      if (cells.has(key)) twice.push(key);
      cells.set(key, parts[i + 1]);
    });
  }
  return { cells, twice };
}
/** A cell as a set: the states in alphabetical order (matrix() joins them with " | ", SPEC with ", "). */
const asSet = (cell: string) =>
  cell
    .split(/[,|]/)
    .map((s) => s.trim())
    .sort()
    .join(", ");

test("SPEC section 5's transition matrix is the matrix built from transition(): every cell, none missing, none extra", () => {
  if (process.env.PRINT_SPEC_MATRIX) console.log(specTables());

  const fromCode = matrix();
  const spec = specMatrix();
  const problems: string[] = spec.twice.map((k) => `${k}: in SPEC twice`);
  const known = new Set<string>();

  for (const r of ROWS) {
    for (const t of TYPES) {
      const key = `${r} x ${t}`;
      const got = spec.cells.get(key);
      known.add(key);
      if (got === undefined) problems.push(`${key}: missing in SPEC`);
      else if (asSet(got) !== asSet(fromCode[r][t]))
        problems.push(`${key}: SPEC says "${got}", transition() gives "${fromCode[r][t]}"`);
    }
  }

  for (const key of spec.cells.keys())
    if (!known.has(key)) problems.push(`${key}: in SPEC, but not a state and an event of the machine`);

  assert.equal(
    problems.length,
    0,
    `SPEC section 5 and the machine differ in ${problems.length} cell(s):\n${problems.join("\n")}`,
  );
  assert.equal(spec.cells.size, 16 * 24);
});

test("initial(): ticket 1, the lock request; lost() and cutResult() are the reset sentence and the rc 9998 result", () => {
  const first = initial(ENV);
  assert.deepEqual(first.machine.state, { s: "checking-lock", ticket: first.machine.issued });
  assert.deepEqual([first.machine.issued, first.machine.crashes, first.outcome], [1, 0, "taken"]);
  assert.deepEqual(first.effects, [{ do: "take-lock", ticket: first.machine.issued, steal: false }]);
  assert.equal(RC_RESET, 9998);
  assert.equal(lost("reset by you"), "session reset: reset by you. Data in memory is lost; your files are kept.");
  assert.deepEqual(cutResult("why", "crash"), CUT("why", "crash"));
  assert.equal(ticketOf(row("other-tab-idle").m.state), null);
  for (const r of ROWS) row(r); // every row is reached from initial() by events
});

// ---- the race scenarios ----

/** A state as a scenario names it: its tag and the fields that matter, tickets as numbers. */
type Looks = { s: RowName } & Record<string, unknown>;

/** A scenario: a path, with each step's state, crash count and every effect, in order. */
function play(start: Path) {
  let at = start;
  return {
    get at() {
      return at;
    },
    /** `f` is taken: the state, every effect in order, and the crash count when named. */
    go(f: Feed, state: Looks, effects: Plain<Effect>[], o: { at?: number; crashes?: 0 | 1; ticket?: number } = {}) {
      at = go(at, f, { at: o.at, ticket: o.ticket === undefined ? undefined : numbered(at, o.ticket) });
      const { step } = at.trail.at(-1)!;

      assert.partialDeepStrictEqual(step.machine.state, state, `${f.type}: the state`);
      assert.equal(step.machine.state.s, state.s);
      assert.deepEqual(step.effects, effects, `${f.type}: the effects, in order`);
      if (o.crashes !== undefined) assert.equal(step.machine.crashes, o.crashes, `${f.type}: the crash count`);
      return this;
    },
    /** `f` changes nothing. `ticket`: the number of the ticket it presents (copied from this path). */
    drop(f: Feed, why: "stale" | "not-valid", ticket?: number) {
      const before = at.m;
      at = feed(at, f, ticket === undefined ? {} : { ticket: numbered(at, ticket) });
      const { step } = at.trail.at(-1)!;

      assert.equal(step.outcome, why, `${f.type}${ticket === undefined ? "" : ` {${ticket}}`}`);
      assert.equal(step.machine, before);
      assert.deepEqual(step.effects, []);
      return this;
    },
  };
}

const closed = { do: "close-dialog", dialog: "download", focusEditor: false } as const;
const up: Plain<Effect>[] = [
  { do: "close-dialog", dialog: "download", focusEditor: true },
  { do: "say", line: "ready" },
  { do: "engine-ready" },
];
const blocked: Plain<Effect>[] = [
  { do: "block-store" },
  { do: "engine-gone" },
  { do: "show-dialog", dialog: "other-tab" },
];
const endReset = (ticket: number, kind: ResetKind, reason: string): Plain<Effect> => ({
  do: "end-worker",
  ticket,
  ending: { kind: "reset", reset: kind, reason: SENTENCE(reason) },
});
const banner = (kind: ResetKind, reason: string, run: RunHead | null = null): Plain<Effect>[] => [
  { do: "add-reset-banner", reason, kind, cause: kind === "crash" ? "error" : null, run },
  { do: "say", line: "reset" },
  { do: "engine-gone" },
];
const failedWith = (reason: FailReason, detail: string): Plain<Effect>[] => [
  closed,
  { do: "say", line: "failed" },
  { do: "warn", text: `the engine didn't start (${reason}): ${detail}` },
];
const BOOM = "the engine crashed (boom)";

const SCENARIOS: Record<string, () => Path[]> = {
  "1. a reset, then a crash of the new start, with late answers: ready once, on the last worker": () => {
    const p = play(row("ready"));
    assert.deepEqual(p.at.m.state, { s: "ready", ticket: 4 });

    p.go(
      { type: "reset" },
      { s: "starting-list", ticket: 5, done: {} },
      [endReset(4, "user", "reset by you"), { do: "fetch-list", ticket: 5 }, ...banner("user", "reset by you")],
      { crashes: 0 },
    )
      .drop({ type: "reset" }, "not-valid")
      .go({ type: "list-checked", build: BUILD }, { s: "starting-worker", ticket: 5 }, [
        { do: "start-worker", ticket: 5, build: BUILD },
      ])
      .go(CRASH, { s: "starting-list", ticket: 6 }, [endReset(5, "crash", BOOM), { do: "fetch-list", ticket: 6 }], {
        crashes: 1,
      }) // no banner, nothing said
      .drop({ type: "stage", stage: "python" }, "stale", 5)
      .drop({ type: "started" }, "stale", 5)
      .go({ type: "list-checked", build: BUILD }, { s: "starting-worker", ticket: 6 }, [
        { do: "start-worker", ticket: 6, build: BUILD },
      ])
      .go({ type: "started" }, { s: "ready", ticket: 6 }, up, { crashes: 0 });

    const said = p.at.trail.flatMap((t) => t.step.effects).filter((e) => e.do === "say" && e.line === "ready");
    assert.equal(said.length, 2, '"Engine ready" once for the first start (the path) and once after the reset');

    return [p.at];
  },
  "2. the lock lost during a download: no worker is ever started": () => {
    const p = play(row("asking"));
    assert.deepEqual([p.at.m.state, p.at.m.issued], [{ s: "asking" }, 2]);

    p.go({ type: "start" }, { s: "downloading", ticket: 3 }, [{ do: "start-download", ticket: 3 }])
      .go({ type: "lock-lost" }, { s: "other-tab-idle" }, [{ do: "abort-download", ticket: 3 }, ...blocked], {
        crashes: 0,
      })
      .drop({ type: "download-progress", received: 5, total: 9 }, "stale", 3)
      .drop({ type: "download-done", build: BUILD }, "stale", 3);

    assert.ok(!p.at.trail.some((t) => t.step.effects.some((e) => e.do === "start-worker")), "no start-worker");
    return [p.at];
  },
  "3. a crash while starting, on the first start: a new start, no banner, nothing said": () => {
    const p = play(row("downloading"));
    p.go({ type: "download-done", build: BUILD }, { s: "starting-worker", ticket: 4, stage: "download" }, [
      { do: "start-worker", ticket: 4, build: BUILD },
      { do: "say", line: { stage: "download" } },
    ]);
    assert.deepEqual(Object.keys(inRow(p.at.m, "starting-worker").done), ["download"]);

    p.go(
      CRASH,
      { s: "starting-list", ticket: 5, done: {} },
      [endReset(4, "crash", BOOM), { do: "fetch-list", ticket: 5 }],
      {
        crashes: 1,
      },
    )
      .go({ type: "list-checked", build: BUILD }, { s: "starting-worker", ticket: 5 }, [
        { do: "start-worker", ticket: 5, build: BUILD },
      ])
      .go({ type: "started" }, { s: "ready", ticket: 5 }, up, { crashes: 0 });

    return [p.at];
  },
  "4. two take-overs: one steal at a time, and a take-over the lock is taken back from changes nothing": () => {
    const p = play(row("other-tab-idle"));
    assert.equal(p.at.m.issued, 1);

    p.go({ type: "take-over" }, { s: "other-tab-taking", ticket: 2 }, [{ do: "take-lock", ticket: 2, steal: true }])
      .drop({ type: "take-over" }, "not-valid")
      .go({ type: "lock-lost" }, { s: "other-tab-idle" }, []) // the dialog stays
      .drop({ type: "lock-answered", owned: true }, "stale", 2) // the store stays blocked
      .go({ type: "take-over" }, { s: "other-tab-taking", ticket: 3 }, [{ do: "take-lock", ticket: 3, steal: true }])
      .go({ type: "lock-answered", owned: true }, { s: "checking-cache", ticket: 4 }, [
        { do: "close-dialog", dialog: "other-tab", focusEditor: false },
        { do: "own-files" },
        { do: "check-cache", ticket: 4 },
      ]);

    return [p.at];
  },
  "5. Break and its endings: rc 1, the run's own rc, the timer first (rc 9998), and \"Don't reset\"": () => {
    const broken = () =>
      play(row("running"))
        .go(
          { type: "break" },
          { s: "breaking", ticket: 4, resetAt: 6000 },
          [
            { do: "interrupt", ticket: 4 },
            { do: "start-break-timer", ticket: 4, ms: 5000 },
          ],
          { at: 1000 },
        )
        .drop({ type: "break" }, "not-valid"); // the first deadline stays

    const ends = [1, 0, 111].map((rc) => {
      const ended = result(rc);
      const p = broken().go({ type: "run-ended", result: ended }, { s: "ready", ticket: 4 }, [
        { do: "cancel-break-timer" },
        { do: "end-run", result: ended },
      ]);
      const last = p.at.trail.at(-1)!.step.effects.at(-1)!;
      assert.ok(
        last.do === "end-run" && last.result === ended && last.result.rc === rc,
        `rc ${rc}: the same object, not rewritten`,
      );
      return p.drop({ type: "break-timeout" }, "not-valid", 4).at; // a timer that fires anyway
    });

    const timer = broken()
      .go(
        { type: "break-timeout" },
        { s: "starting-list", ticket: 5 },
        [
          { do: "cancel-break-timer" },
          endReset(4, "break", "the code did not stop at Break"),
          { do: "fetch-list", ticket: 5 },
          ...banner("break", "the code did not stop at Break", HEAD),
          { do: "end-run", result: CUT(SENTENCE("the code did not stop at Break"), "break") },
        ],
        { crashes: 0 },
      )
      .drop({ type: "run-ended", result: result(1) }, "stale", 4).at;

    const kept = result(1);
    const waited = broken()
      .go({ type: "keep-waiting" }, { s: "waiting", ticket: 4 }, [{ do: "cancel-break-timer" }])
      .go({ type: "run-ended", result: kept }, { s: "ready", ticket: 4 }, [{ do: "end-run", result: kept }]).at;

    return [...ends, timer, waited];
  },
  "6. a second crash: failed-twice, which nothing but losing the lock leaves; the count survives a failed start":
    () => {
      const crash = (reason: "memory" | "unknown" | "download") =>
        ({ type: "crashed", cause: "error", reason, detail: "boom" }) as const;

      const twice = (reason: "memory" | "unknown" | "download") => {
        const detail = "the engine's worker failed twice (boom); reload the page";
        const p = play(row("ready"))
          .go(
            crash(reason),
            { s: "starting-list", ticket: 5 },
            [endReset(4, "crash", BOOM), { do: "fetch-list", ticket: 5 }, ...banner("crash", BOOM)],
            { crashes: 1 },
          )
          .go({ type: "list-checked", build: BUILD }, { s: "starting-worker", ticket: 5 }, [
            { do: "start-worker", ticket: 5, build: BUILD },
          ])
          .go(
            crash(reason),
            { s: "failed-twice", reason, detail },
            [
              { do: "end-worker", ticket: 5, ending: { kind: "failed-twice", reason: detail } },
              ...(reason === "memory" ? [] : [{ do: "forget-download" } as const]),
              closed,
              { do: "say", line: "failed-twice" },
              { do: "warn", text: `the engine didn't start (${reason}): ${detail}` },
            ],
            { crashes: 0 },
          )
          .drop({ type: "started" }, "stale", 5)
          .drop({ type: "start" }, "not-valid")
          .drop({ type: "reset" }, "not-valid");
        return p.at;
      };

      // the variant: a crash, then a start that fails, then "Try again" and a crash: failed twice at once
      const p = play(row("ready"))
        .go(
          CRASH,
          { s: "starting-list", ticket: 5 },
          [endReset(4, "crash", BOOM), { do: "fetch-list", ticket: 5 }, ...banner("crash", BOOM)],
          { crashes: 1 },
        )
        .go({ type: "list-checked", build: BUILD }, { s: "starting-worker", ticket: 5 }, [
          { do: "start-worker", ticket: 5, build: BUILD },
        ])
        .go(
          { type: "start-failed", reason: "unknown", detail: "mount failed" },
          { s: "failed", reason: "unknown" },
          [
            { do: "end-worker", ticket: 5, ending: { kind: "failed", reason: "mount failed" } },
            ...failedWith("unknown", "mount failed"),
          ],
          { crashes: 1 },
        )
        .go({ type: "start" }, { s: "downloading", ticket: 6 }, [{ do: "start-download", ticket: 6 }], { crashes: 1 })
        .go(
          { type: "download-done", build: BUILD },
          { s: "starting-worker", ticket: 7 },
          [
            { do: "start-worker", ticket: 7, build: BUILD },
            { do: "say", line: { stage: "download" } },
          ],
          { crashes: 1 },
        );

      p.go(
        CRASH,
        { s: "failed-twice", reason: "unknown" },
        [
          {
            do: "end-worker",
            ticket: 7,
            ending: { kind: "failed-twice", reason: "the engine's worker failed twice (boom); reload the page" },
          },
          { do: "forget-download" },
          closed,
          { do: "say", line: "failed-twice" },
          {
            do: "warn",
            text: "the engine didn't start (unknown): the engine's worker failed twice (boom); reload the page",
          },
        ],
        { crashes: 0 },
      );

      return [twice("memory"), twice("unknown"), twice("download"), p.at];
    },
  "7. the lock lost while the cache check is pending: no download, no worker": () => [
    play(row("checking-cache"))
      .go({ type: "lock-lost" }, { s: "other-tab-idle" }, blocked)
      .drop({ type: "cache-checked", cached: true }, "stale", 2).at,
  ],
  '8. "Not now" during the download, which then completes: no start': () => [
    play(row("downloading"))
      .go({ type: "decline" }, { s: "declined" }, [
        { do: "abort-download", ticket: 3 },
        closed,
        { do: "say", line: "download-stopped" },
      ])
      .drop({ type: "download-done", build: BUILD }, "stale", 3).at,
  ],
  "9. a run cut by losing the lock: the store is blocked before the run's result is handed over": () => [
    play(row("running")).go(
      { type: "lock-lost" },
      { s: "other-tab-idle" },
      [
        { do: "end-worker", ticket: 4, ending: { kind: "stopped", reason: SENTENCE("another tab took over") } },
        ...blocked,
        { do: "end-run", result: CUT(SENTENCE("another tab took over"), "stopped") },
      ],
      { crashes: 0 },
    ).at,
  ],
  "10. a crash during a run, with the result on its way": () => [
    play(row("running"))
      .go(
        CRASH,
        { s: "starting-list", ticket: 5 },
        [
          endReset(4, "crash", BOOM),
          { do: "fetch-list", ticket: 5 },
          ...banner("crash", BOOM, HEAD),
          { do: "end-run", result: CUT(SENTENCE(BOOM), "crash") },
        ],
        { crashes: 1 },
      )
      .drop({ type: "run-ended", result: result(0) }, "stale", 4).at,
  ],
  "11. a wrong ticket: an older download's progress": () => [
    play(row("downloading"))
      .go({ type: "stop-download" }, { s: "declined" }, [
        { do: "abort-download", ticket: 3 },
        closed,
        { do: "say", line: "download-stopped" },
      ])
      .go({ type: "start" }, { s: "downloading", ticket: 4, received: 0 }, [{ do: "start-download", ticket: 4 }])
      // the first download's reply is bound to 3
      .drop({ type: "download-progress", received: 5, total: 9 }, "stale", 3)
      .go(
        { type: "download-progress", received: 7, total: 9 },
        { s: "downloading", ticket: 4, received: 7, total: 9 },
        [],
      ).at,
  ],
  "12. with no engine a run is not valid; Start engine (ask) opens the prompt and nothing runs: not when the engine is ready, nor after a crash on the way; Run then runs":
    () => {
      const p = play(row("declined"))
        .drop(RUN, "not-valid") // no engine: a run does nothing, and opens no prompt
        // "Start engine"
        .go({ type: "ask" }, { s: "asking" }, [{ do: "show-dialog", dialog: "download" }])
        .drop(RUN, "not-valid") // nor while the prompt asks
        // again: the prompt again
        .go({ type: "ask" }, { s: "asking" }, [{ do: "show-dialog", dialog: "download" }])
        .go({ type: "start" }, { s: "downloading", ticket: 3 }, [{ do: "start-download", ticket: 3 }])
        .drop(RUN, "not-valid") // Run during the download is refused, as before
        .go({ type: "download-done", build: BUILD }, { s: "starting-worker", ticket: 4 }, [
          { do: "start-worker", ticket: 4, build: BUILD },
          { do: "say", line: { stage: "download" } },
        ])
        .go(CRASH, { s: "starting-list", ticket: 5 }, [endReset(4, "crash", BOOM), { do: "fetch-list", ticket: 5 }], {
          crashes: 1,
        })
        .go({ type: "list-checked", build: BUILD }, { s: "starting-worker", ticket: 5 }, [
          { do: "start-worker", ticket: 5, build: BUILD },
        ])
        // ready, and nothing was sent
        .go({ type: "started" }, { s: "ready", ticket: 5 }, up, { crashes: 0 });

      assert.ok(
        p.at.trail.every((t) => !t.step.effects.some((f) => f.do === "send-run")),
        "nothing is sent before the visitor runs again",
      );

      p.go(RUN, { s: "running", ticket: 5, run: HEAD }, [{ do: "send-run", ticket: 5, code: "display 1", head: HEAD }]);

      // "Not now" after Start engine: the prompt closes, and nothing is left to drop
      const notNow = play(row("none"))
        .drop(RUN, "not-valid")
        .go({ type: "ask" }, { s: "asking" }, [{ do: "show-dialog", dialog: "download" }])
        .go({ type: "decline" }, { s: "declined" }, [closed]).at;

      // after a failed start a run is not valid either, and Start engine there is `start` (the banner's "Try again")
      const failed = play(row("failed"))
        .drop(RUN, "not-valid")
        .drop({ type: "ask" }, "not-valid")
        .go({ type: "start" }, { s: "downloading", ticket: 4, received: 0 }, [{ do: "start-download", ticket: 4 }]).at;

      // another tab has the engine: Start engine goes into the take-over dialog, never to a start; the visitor's
      // choice there takes the lock
      const other = play(row("other-tab-idle"))
        .drop(RUN, "not-valid")
        .drop({ type: "start" }, "not-valid")
        .go({ type: "ask" }, { s: "other-tab-idle" }, [{ do: "show-dialog", dialog: "other-tab" }])
        .go({ type: "take-over" }, { s: "other-tab-taking", ticket: 2 }, [{ do: "take-lock", ticket: 2, steal: true }])
        .drop({ type: "ask" }, "not-valid").at; // the take-over is in progress: the button is off

      return [p.at, notNow, failed, other];
    },
  "13. Download or Run pressed at load, before the lock or the cache check answers: refused": () => [
    play(row("checking-lock"))
      .drop({ type: "start" }, "not-valid")
      .drop(RUN, "not-valid")
      .drop({ type: "ask" }, "not-valid").at,
    play(row("checking-cache"))
      .drop({ type: "start" }, "not-valid")
      .drop(RUN, "not-valid")
      .drop({ type: "ask" }, "not-valid")
      .go({ type: "cache-checked", cached: false }, { s: "asking" }, [{ do: "show-dialog", dialog: "download" }]).at,
  ],
  "14. the list fetch of a restart fails, or the lock is lost meanwhile: no worker is made": () => {
    const restart = () =>
      play(row("ready")).go({ type: "reset" }, { s: "starting-list", ticket: 5 }, [
        endReset(4, "user", "reset by you"),
        { do: "fetch-list", ticket: 5 },
        ...banner("user", "reset by you"),
      ]);

    const updated = restart().go(
      { type: "list-failed", reason: "updated", detail: "dofile was updated: reload the page" },
      { s: "failed", reason: "updated" },
      failedWith("updated", "dofile was updated: reload the page"),
      { crashes: 0 },
    ).at;

    const offline = restart()
      .go(
        { type: "list-failed", reason: "download", detail: "Failed to fetch" },
        { s: "failed", reason: "download" },
        failedWith("download", "Failed to fetch"),
      )
      .go({ type: "start" }, { s: "downloading", ticket: 6 }, [{ do: "start-download", ticket: 6 }]).at;

    const lostLock = restart()
      .go({ type: "lock-lost" }, { s: "other-tab-idle" }, blocked)
      .drop({ type: "list-checked", build: BUILD }, "stale", 5).at;

    for (const at of [updated, offline, lostLock]) {
      const after = at.trail.slice(row("ready").trail.length).flatMap((t) => t.step.effects);
      assert.equal(
        after.filter((e) => e.do === "end-worker").length,
        1,
        "only the reset's end-worker: there is no worker 5 to end",
      );
      assert.ok(!after.some((e) => e.do === "start-worker"));
    }
    return [updated, offline, lostLock];
  },
  "15. a reset during a run, and a run's own end: ordinary steps": () => {
    const ended = result(0);
    return [
      play(row("running")).go({ type: "reset" }, { s: "starting-list", ticket: 5 }, [
        endReset(4, "user", "reset by you"),
        { do: "fetch-list", ticket: 5 },
        ...banner("user", "reset by you", HEAD),
        { do: "end-run", result: CUT(SENTENCE("reset by you"), "user") },
      ]).at,
      play(row("running")).go({ type: "run-ended", result: ended }, { s: "ready", ticket: 4 }, [
        { do: "end-run", result: ended },
      ]).at,
    ];
  },
  "16. the lock lost before its answer is dispatched: the store stays blocked": () => [
    play(row("checking-lock"))
      .go({ type: "lock-lost" }, { s: "other-tab-idle" }, blocked)
      .drop({ type: "lock-answered", owned: true }, "stale", 1).at,
  ],
};
for (const [name, run] of Object.entries(SCENARIOS))
  test(`scenario ${name}`, () => {
    run();
  });

// ---- the properties: over every cell, every row's path and every step of every scenario ----

const everyMove = (): Moved[] => [
  ...CASES.map((c) => ({ before: c.from.m, event: c.event, step: pure(c.from.m, c.event) })),
  ...ROWS.flatMap((r) => row(r).trail),
  ...Object.values(SCENARIOS).flatMap((run) => run().flatMap((at) => at.trail)),
];
const count = (step: Step, name: Effect["do"]) => step.effects.filter((e) => e.do === name).length;
const running = (s: State) => s.s === "running" || s.s === "breaking" || s.s === "waiting";
/** The states with a live worker, and its ticket. `starting-list` holds the ticket of a worker that is not made yet. */
const liveWorker = (s: State): Ticket | null =>
  s.s === "starting-worker" || s.s === "ready" || running(s) ? ticketOf(s) : null;
const says = (m: Moved) => `${m.before.state.s} x ${m.event.type} -> ${m.step.machine.state.s}`;
/** Every ticket a step shows: the new state's and the effects'. */
const ticketsOf = (step: Step): Ticket[] =>
  [ticketOf(step.machine.state), ...step.effects.map((e) => ("ticket" in e ? e.ticket : null))].filter(
    (n) => n !== null,
  );

test("property: an event that is stale or not valid changes nothing: the same machine, no effects", () => {
  const moves = everyMove();
  assert.ok(moves.length > 600, `${moves.length} steps`);

  for (const m of moves) {
    if (m.step.outcome === "taken") continue;
    assert.equal(m.step.machine, m.before, says(m));
    assert.deepEqual(m.step.effects, [], says(m));
    assert.equal(
      m.step.outcome,
      "ticket" in m.event && m.event.ticket !== ticketOf(m.before.state) ? "stale" : "not-valid",
      says(m),
    );
  }
});

test("property: a transition from running, breaking or waiting to a state that is none of those has exactly one end-run, as its last effect; no other has one", () => {
  for (const m of everyMove()) {
    const cut = running(m.before.state) && !running(m.step.machine.state);
    assert.equal(count(m.step, "end-run"), cut ? 1 : 0, says(m));
    if (cut) assert.equal(m.step.effects.at(-1)!.do, "end-run", `${says(m)}: last`);
  }
});

test("property: no run is held: send-run comes only from a run in ready, with that run's code and head, and no state keeps a run's code", () => {
  let sent = 0;

  for (const m of everyMove()) {
    const sends = m.step.effects.filter((e) => e.do === "send-run");
    if (m.event.type === "run" && m.before.state.s === "ready") {
      sent++;
      assert.deepEqual(
        sends.map(({ code, head }) => ({ code, head })),
        [{ code: m.event.code, head: m.event.head }],
        says(m),
      );
    } else assert.equal(sends.length, 0, says(m));
    assert.ok(!JSON.stringify(m.step.machine.state).includes('"code"'), `${says(m)}: a state with a run's code`);
  }

  assert.ok(sent > 0);
});

test("property: a transition from ready, running, breaking or waiting to a state that does not hold the same worker has engine-gone, once", () => {
  for (const m of everyMove()) {
    const a = m.before.state;
    const b = m.step.machine.state;
    if (a.s !== "ready" && !running(a)) continue;
    assert.equal(count(m.step, "engine-gone"), liveWorker(b) === liveWorker(a) ? 0 : 1, says(m));
  }
});

test("property: a ticket is issued once: no state holds one above `issued`, `issued` never goes down, and a new ticket is the old `issued` + 1", () => {
  for (const m of everyMove()) {
    const was = m.before.issued;
    const now = m.step.machine.issued;
    assert.ok(now === was || now === was + 1, `${says(m)}: issued ${was} -> ${now}`);
    for (const n of ticketsOf(m.step)) {
      assert.ok(n <= now, `${says(m)}: ticket ${n} above issued ${now}`);
      if (n > was) assert.equal(n, was + 1, says(m));
    }

    assert.ok((ticketOf(m.before.state) ?? 0) <= was);
  }
});

test("property: the machine only asks for answers it can accept: an answered effect carries the ticket the new state holds", () => {
  const answered = new Set<string>(Object.values(ASKED_BY));
  let seen = 0;

  for (const m of everyMove()) {
    for (const e of m.step.effects) {
      if (!("ticket" in e) || !answered.has(e.do)) continue;
      seen++;
      assert.equal(e.ticket, ticketOf(m.step.machine.state), `${says(m)}: ${e.do}`);
    }
  }

  assert.ok(seen > 100);
});

test("property: every exit from breaking cancels the Break timer, before any end-worker; start-break-timer only from running to breaking", () => {
  for (const m of everyMove()) {
    const a = m.before.state.s;
    const b = m.step.machine.state.s;
    const names = m.step.effects.map((e) => e.do);
    if (a === "breaking" && b !== "breaking") {
      assert.equal(count(m.step, "cancel-break-timer"), 1, says(m));
      if (names.includes("end-worker"))
        assert.ok(names.indexOf("cancel-break-timer") < names.indexOf("end-worker"), `${says(m)}: before end-worker`);
    } else {
      assert.equal(count(m.step, "cancel-break-timer"), 0, says(m));
    }

    assert.equal(count(m.step, "start-break-timer"), a === "running" && b === "breaking" ? 1 : 0, says(m));
  }
});

test("property: every exit from downloading that is not that download's own end aborts it, once, with the state's ticket; no other transition aborts", () => {
  const exits = new Set<string>(); // event and crash count

  for (const m of everyMove()) {
    const a = m.before.state;
    const aborts = m.step.effects.filter((e) => e.do === "abort-download");
    const own = m.event.type === "download-done" || m.event.type === "download-failed";
    if (a.s === "downloading" && m.step.machine.state.s !== "downloading" && !own) {
      exits.add(`${m.event.type} ${m.before.crashes}`);
      assert.deepEqual(aborts, [{ do: "abort-download", ticket: a.ticket }], says(m));
    } else {
      assert.deepEqual(aborts, [], says(m));
    }
  }

  assert.ok(exits.size >= 4, "decline, stop-download and lock-lost, with the crash count at 0 and at 1");
  for (const exit of ["decline", "stop-download", "lock-lost"].flatMap((e) => [`${e} 0`, `${e} 1`]))
    assert.ok(exits.has(exit), `${exit}: among ${[...exits].join(", ")}`);
});

test("property: one live worker: start-worker only from downloading and starting-list, into starting-worker with that ticket; a worker that is left is ended, once, and nothing else is", () => {
  for (const m of everyMove()) {
    const a = m.before.state;
    const b = m.step.machine.state;
    const was = liveWorker(a);
    const starts = m.step.effects.filter((e) => e.do === "start-worker");
    const ends = m.step.effects.filter((e) => e.do === "end-worker");

    if (starts.length) {
      assert.ok(a.s === "downloading" || a.s === "starting-list", says(m));
      assert.equal(starts.length, 1, says(m));
      assert.deepEqual([b.s, liveWorker(b)], ["starting-worker", starts[0].ticket], says(m));
    }

    if (was !== null && liveWorker(b) !== was)
      assert.deepEqual(
        ends.map((e) => e.ticket),
        [was],
        says(m),
      );
    else assert.deepEqual(ends, [], says(m));
  }
});

test("property: over every path, the effects never make a second worker while one is live, and never end one that was not made", () => {
  const paths = [...ROWS.map((r) => row(r)), ...Object.values(SCENARIOS).flatMap((run) => run())];
  for (const at of paths) {
    let live: Ticket | null = null;
    let made = 0;

    for (const e of stepsOf(at).flatMap((s) => s.effects)) {
      if (e.do === "start-worker") {
        assert.equal(live, null, "a worker is still live");
        live = e.ticket;
        made++;
      }

      if (e.do === "end-worker") {
        assert.equal(e.ticket, live, "the worker that is ended is the live one");
        live = null;
      }
    }

    assert.equal(live, liveWorker(at.m.state), `at the end of the path (${made} workers)`);
  }
});

// ---- what must not compile ----
// Each line marked @ts-expect-error fails `npm run check` if it starts to compile: the compiler's refusals are not
// lost. `dispatch` and `reply` stand for the controller's (src/app/controllers/engine.ts), with the same signatures.

// @ts-expect-error an effect with a ticket and no row
export type NoRow = Expect<AnswersOk<Omit<Answers, "interrupt">>>;
// @ts-expect-error a row for an effect without a ticket
export type RowWithoutTicket = Expect<AnswersOk<Answers & { "own-files": never }>>;
// biome-ignore format: @ts-expect-error covers the next line only, so the type stays on one line
// @ts-expect-error an event without a ticket as an answer
export type PlainAnswer = Expect<AnswersOk<Omit<Answers, "take-lock"> & { "take-lock": "lock-answered" | "lock-lost" }>>;
// @ts-expect-error an event with a ticket that no effect is answered with
export type NoEffect = Expect<AnswersOk<Omit<Answers, "start-break-timer"> & { "start-break-timer": never }>>;
// @ts-expect-error an event under two effects
export type TwoEffects = Expect<AnswersOk<Omit<Answers, "interrupt"> & { interrupt: "started" }>>;
// @ts-expect-error a misspelt event
export type Misspelt = Expect<AnswersOk<Omit<Answers, "take-lock"> & { "take-lock": "lock-answerd" }>>;

/** Never called: only compiled. */
export function mustNotCompile(
  machine: Machine,
  ticket: Ticket,
  endWorker: Extract<Effect, { do: "end-worker" }>,
  dispatch: (event: PlainEvent) => Step | null,
  say: Reply<"start-download">,
  reply: <K extends Answered>(effect: TicketedEffect & { do: K }) => Reply<K>,
) {
  // @ts-expect-error a number is not a Ticket
  const made: Ticket = 4;
  // @ts-expect-error a counter cannot be written as a literal
  const forged: Machine = { ...machine, issued: 0 };
  // @ts-expect-error an event with a ticket is not a PlainEvent, so dispatch does not take it
  dispatch({ type: "download-progress", ticket, received: 1, total: 2 });
  // @ts-expect-error an answer has no ticket
  say({ type: "download-done", build: null, ticket });
  // @ts-expect-error not an answer of this effect
  say({ type: "started" });
  // @ts-expect-error an effect that is never answered gets no reply
  reply(endWorker);
  // @ts-expect-error a case of view() that builds a field the member does not have
  const shown: EngineState = { s: "ready", ticket };
  return [made, forged, shown];
}

// ---- SPEC section 5's states x groups table ----
// `PRINT_SPEC_MATRIX=1 node --test test/machine.test.ts` prints the table.
/** The table as SPEC section 5 has it: one row per state, a mark where the state is in the group. */
function groupsTable(): string {
  const names = Object.keys(GROUPS) as GroupName[];
  return [
    `| State | ${names.map((g) => `\`${g}\``).join(" | ")} |`,
    `|---|${names.map(() => "---").join("|")}|`,
    ...ROWS.map((r) => `| \`${r}\` | ${names.map((g) => (isIn(g, { s: r }) ? "x" : "·")).join(" | ")} |`),
  ].join("\n");
}

test("SPEC section 5's states x groups table is the groups machine.ts writes", () => {
  if (process.env.PRINT_SPEC_MATRIX) console.log(groupsTable());

  const text = readFileSync(fileURLToPath(new URL("../../docs/design/SPEC.md", import.meta.url)), "utf8");
  const section = text.slice(text.indexOf("\n## 5. "), text.indexOf("\n## 6. "));
  const at = section.indexOf("\n### States and groups");
  assert.ok(at >= 0, 'SPEC section 5 has no "### States and groups"');

  const end = section.indexOf("\n### ", at + 1);
  const rows = section
    .slice(at, end < 0 ? undefined : end)
    .split("\n")
    .filter((l) => l.startsWith("|"))
    .join("\n");

  assert.equal(rows, groupsTable());
});
