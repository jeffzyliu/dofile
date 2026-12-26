// The loop around the engine's state machine (machine.ts). An event comes in; the machine answers with the next state
// and a list of effects; this file shows the state, through the `engine` signal, and performs the effects in order. It
// decides nothing itself.
//
// Performing an effect can raise another event. That one waits in the queue until the step is over, so the machine sees
// one event at a time.

import type { EngineState, RunHead } from "#app/types.ts";
import type { ClientError, ReadOps, RunResult, ViewOp } from "#engine/types.ts";
import { BREAK_GRACE_MS } from "#engine/types.ts";

import { FAILED, FAILED_TWICE, SAY, stageNow } from "#app/lib/engine/status-words.ts";
import type {
  Answered,
  AnyAnswer,
  Effect,
  Env,
  FetchFailReason,
  Machine,
  MachineEvent,
  PlainEvent,
  Reply,
  RowName,
  State,
  Step,
  Ticket,
  TicketedEffect,
} from "#engine/machine.ts";
import { initial, RC_RESET, transition } from "#engine/machine.ts";

import { engineBytes, engineWriter } from "#app/state/engine.ts";
import { ask as askFocus, fromAnywhere } from "#app/state/focus-targets.ts";
import * as Notices from "#app/state/notices.ts";
import { runningHead } from "#app/state/run.ts";
import { resolvedTheme } from "#app/state/theme.ts";

import type { Builds, Lifecycle, Reader } from "#engine/client.ts";

import { block, own } from "./files.ts";

// ---- the wiring ----

interface RunHandlers {
  began(head: RunHead, theme: "light" | "dark", code: string): void;
  log(text: string): void;
  ended(result: RunResult): void;
  engineReady(): void;
  engineGone(): void;
}
type EngineLock = { take(o?: { steal?: boolean }): Promise<boolean> };
type Drop = { type: MachineEvent["type"]; ticket?: number; row: RowName; why: "stale" | "not-valid" };

type Handles = {
  breakTimer: ReturnType<typeof setTimeout> | undefined;
  download: { ticket: Ticket; stop: AbortController } | null;
  offGraphics: (() => void) | null;
};
/**
 * What one connectEngine set up. A reply remembers its wiring and does nothing once another has replaced it: every
 * machine counts its tickets from 1, so a ticket alone cannot tell two machines apart.
 */
type Wiring = {
  env: Env;
  reader: Reader;
  perform: (effect: Effect) => void;
  handles: Handles;
  machine: Machine | null;
  queue: MachineEvent[];
  stepping: boolean;
  dropped: Drop[];
};
let wiring: Wiring | null = null;
const DROPS_KEPT = 200;
const runHandlers: RunHandlers = { began() {}, log() {}, ended() {}, engineReady() {}, engineGone() {} };

function connectEngine({
  client,
  lock,
  snapshotStart,
  manual,
  graceMs = BREAK_GRACE_MS,
  canInterrupt = typeof SharedArrayBuffer !== "undefined",
}: {
  client: Reader & Lifecycle & Builds;
  lock: EngineLock;
  snapshotStart: boolean;
  manual: boolean;
  graceMs?: number;
  canInterrupt?: boolean;
}) {
  if (wiring) {
    const { offGraphics, breakTimer, download } = wiring.handles;
    offGraphics?.();
    clearTimeout(breakTimer);
    download?.stop.abort();
  }

  const handles: Handles = {
    breakTimer: undefined,
    download: null,
    offGraphics:
      client.onGraphics?.((p) => {
        engineWriter.graphicsPart.value = p;
      }) ?? null,
  };

  wiring = {
    env: { snapshotStart, canInterrupt, graceMs, engineBytes, manual },
    reader: client,
    perform: performer(client, client, lock, handles),
    handles,
    machine: null,
    queue: [],
    stepping: false,
    dropped: [],
  };
}

function connected(): Wiring {
  if (!wiring) throw new Error("the engine controller is not connected: call connectEngine() first");
  return wiring;
}

function connectRun(handlers: RunHandlers) {
  Object.assign(runHandlers, handlers);
}

const drops = (): Drop[] => [...(wiring?.dropped ?? [])];

// ---- events in, effects out ----

function open(): void {
  const mine = connected();
  if (mine.machine) throw new Error("open() was called twice on one wiring");
  const first = initial(mine.env);
  mine.stepping = true;
  try {
    apply(mine, first, null);
  } finally {
    mine.stepping = false;
  }
  drain(mine, null);
}

function dispatch(event: PlainEvent): Step | null {
  return enqueue(event);
}

// How a performer answers its effect: under the effect's ticket, by which the machine knows a late answer.
const reply = <K extends Answered>(effect: TicketedEffect & { do: K }): Reply<K> => {
  const mine = wiring;
  return (answer) => {
    if (mine !== wiring) return;
    const said: AnyAnswer = answer;
    enqueue({ ...said, ticket: effect.ticket });
  };
};

function enqueue(happening: PlainEvent | (AnyAnswer & { ticket: Ticket })): Step | null {
  if (!wiring?.machine) throw new Error("the engine controller is not open: call open() first");
  const event: MachineEvent = { ...happening, at: Date.now() };
  wiring.queue.push(event);
  return wiring.stepping ? null : drain(wiring, event);
}

function drain(mine: Wiring, watched: MachineEvent | null): Step | null {
  let watchedStep: Step | null = null;
  mine.stepping = true;

  try {
    while (mine === wiring && mine.machine) {
      const event = mine.queue.shift();
      if (!event) break;
      const step = transition(mine.machine, event);
      if (event === watched) watchedStep = step;
      apply(mine, step, event);
    }
  } finally {
    mine.stepping = false;
  }
  return watchedStep;
}

function apply(mine: Wiring, step: Step, event: MachineEvent | null) {
  const before = mine.machine;
  mine.machine = step.machine;

  if (event && step.outcome !== "taken") {
    mine.dropped.push({
      type: event.type,
      ...("ticket" in event ? { ticket: event.ticket } : {}),
      row: step.machine.state.s,
      why: step.outcome,
    });
    if (mine.dropped.length > DROPS_KEPT) mine.dropped.shift();
    return;
  }

  try {
    if (step.machine.state !== before?.state) engineWriter.engine.value = view(step.machine.state);
  } finally {
    // even when a view throws on the new state: skipping the effects of a reset would leave the old worker running
    for (const effect of step.effects) {
      if (mine !== wiring) break;
      mine.perform(effect);
    }
  }
}

/** Field by field: a spread would carry the ticket into the views, where the types do not show it. */
function view(state: State): EngineState {
  switch (state.s) {
    case "checking-lock":
    case "checking-cache":
    case "none":
    case "declined":
    case "asking":
    case "ready":
    case "other-tab-idle":
    case "other-tab-taking":
      return { s: state.s };
    case "downloading":
      return { s: "downloading", received: state.received, total: state.total, t0: state.t0 };
    case "starting-list":
    case "starting-worker":
      return { s: state.s, stage: state.stage, t0: state.t0, done: state.done };
    case "running":
    case "waiting":
      return { s: state.s, run: state.run, t0: state.t0 };
    case "breaking":
      return { s: "breaking", run: state.run, t0: state.t0, resetAt: state.resetAt };
    case "failed":
      return { s: "failed", reason: state.reason, detail: state.detail, message: FAILED[state.reason] };
    case "failed-twice":
      return { s: "failed-twice", reason: state.reason, detail: state.detail, message: FAILED_TWICE };
    default:
      return state satisfies never;
  }
}

const isUpdated = (e: ClientError): boolean => e?.kind === "updated";
const failReason = (e: ClientError): FetchFailReason =>
  isUpdated(e) ? "updated" : e?.reason === "download" ? "download" : "unknown";

const ENDINGS = new Set<ClientError["kind"] | undefined>(["reset", "stopped", "failed", "failed-twice"]);

function performer(lifecycle: Lifecycle, builds: Builds, lock: EngineLock, handles: Handles): (effect: Effect) => void {
  function startDownload(ticket: Ticket, say: Reply<"start-download">) {
    const stop = new AbortController();
    handles.download = { ticket, stop };

    builds
      .download({
        signal: stop.signal,
        onProgress: ({ received, total }) => say({ type: "download-progress", received, total }),
      })
      .then(
        (done) => say({ type: "download-done", build: done.build }),
        (e) => {
          if (e?.name !== "AbortError") {
            say({
              type: "download-failed",
              reason: failReason(e),
              detail: String(e?.message ?? e),
            });
          }
        },
      );
  }

  function sendRun({ ticket, code, head }: Extract<Effect, { do: "send-run" }>, say: Reply<"send-run">) {
    const theme = resolvedTheme.value;
    runHandlers.began(head, theme, code);

    lifecycle
      .run(ticket, { code, fresh_locals: head.fresh_locals, plot_theme: theme }, (text) => runHandlers.log(text))
      .then(
        (result) => say({ type: "run-ended", result }),
        (e: ClientError) => {
          // an ending came from the machine, which has already cut the run
          if (!ENDINGS.has(e?.kind)) {
            say({ type: "run-failed", message: String(e?.message ?? e), ...(e?.saved && { saved: e.saved }) });
          }
        },
      );
  }

  return (effect) => {
    switch (effect.do) {
      case "take-lock": {
        const say = reply(effect);
        void lock.take({ steal: effect.steal }).then((owned) => say({ type: "lock-answered", owned }));
        return;
      }
      case "own-files":
        return own();
      case "block-store":
        return block();
      case "check-cache": {
        const say = reply(effect);
        void builds.cached().then((cached) => say({ type: "cache-checked", cached }));
        return;
      }
      case "start-download":
        return startDownload(effect.ticket, reply(effect));
      case "abort-download":
        if (handles.download?.ticket === effect.ticket) handles.download.stop.abort();
        return;
      case "fetch-list": {
        const say = reply(effect);
        builds.build().then(
          (build) => say({ type: "list-checked", build }),
          (e: ClientError) =>
            say({
              type: "list-failed",
              reason: failReason(e),
              detail: String(e?.message ?? e),
            }),
        );
        return;
      }
      case "forget-download":
        void builds.forgetDownload();
        return;
      case "start-worker":
        return lifecycle.start(effect.ticket, effect.build, reply(effect));
      case "end-worker":
        return lifecycle.end(effect.ticket, effect.ending);
      case "send-run":
        return sendRun(effect, reply(effect));
      case "interrupt":
        return lifecycle.interrupt(effect.ticket);
      case "start-break-timer": {
        const say = reply(effect);
        handles.breakTimer = setTimeout(() => say({ type: "break-timeout" }), effect.ms);
        return;
      }
      case "cancel-break-timer":
        clearTimeout(handles.breakTimer);
        handles.breakTimer = undefined;
        return;
      case "end-run":
        return runHandlers.ended(effect.result);
      case "engine-ready":
        // removes the banner whatever its cause; a start without a store adds it again right after
        Notices.dismiss({ b: "store-failed", cause: "open" });
        return runHandlers.engineReady();
      case "engine-gone":
        return runHandlers.engineGone();
      case "show-dialog":
        Notices.openDialog({ d: effect.dialog });
        return;
      case "close-dialog":
        if (!Notices.closeDialog(effect.dialog)) return;

        // the page is inert until the render that removes the dialog, so the editor takes the focus then
        if (effect.focusEditor) askFocus("editor", { from: fromAnywhere });
        return;
      case "add-reset-banner":
        return Notices.addBanner({
          b: "reset",
          reason: effect.reason,
          kind: effect.kind,
          cause: effect.cause,
          run: effect.run && runningHead.value,
        });
      case "add-store-banner":
        return Notices.addBanner({ b: "store-failed", cause: effect.cause });
      case "say":
        return Notices.say(typeof effect.line === "string" ? SAY[effect.line] : stageNow[effect.line.stage]);
      case "warn":
        return console.warn(`[dofile] ${effect.text}`);
      default:
        return effect satisfies never;
    }
  };
}

// ---- the actions: each is one event. The machine's table says where each acts; anywhere else it does nothing. ----

function start(): void {
  dispatch({ type: "start" });
}

/** Opens the download prompt, or the take-over dialog when another tab has the engine. */
function ask(): void {
  dispatch({ type: "ask" });
}

function decline(): void {
  dispatch({ type: "decline" });
}

function stopDownload(): void {
  dispatch({ type: "stop-download" });
}

function reset(): void {
  dispatch({ type: "reset" });
}

function takeOver(): void {
  dispatch({ type: "take-over" });
}

function lost(): void {
  dispatch({ type: "lock-lost" });
}

function breakRun(): void {
  dispatch({ type: "break" });
}

function keepWaiting(): void {
  dispatch({ type: "keep-waiting" });
}

/** False when the engine was not ready: the run is dropped, not kept for later. */
function run(code: string, head: RunHead): boolean {
  if (wiring?.stepping) {
    throw new Error(
      "run() was called while a step of the engine's state machine is in progress: call it after the step, for example when the run's promise has resolved",
    );
  }
  return dispatch({ type: "run", code, head })?.outcome === "taken";
}

async function call<K extends ViewOp>(op: K, args?: ReadOps[K]["args"]): Promise<ReadOps[K]["result"]> {
  return connected().reader.query(op, args);
}

/** A result the machine made up, for a run that was cut or could not be run: it has no log of its own. */
const isMachineResult = (r: RunResult) => r.rc === RC_RESET && "kind" in r;

export type { RunHandlers };
export {
  ask,
  breakRun,
  call,
  connectEngine,
  connectRun,
  decline,
  drops,
  isMachineResult,
  keepWaiting,
  lost,
  open,
  reset,
  run,
  start,
  stopDownload,
  takeOver,
};
