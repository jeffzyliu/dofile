// Each button holds every label it can have, so nothing moves when the engine's state changes.

import { otherTab, runOn } from "#app/lib/engine/predicates.ts";
import { BREAK_GUARD_MS } from "#app/lib/input/break-guard.ts";
import { PILL_WIDEST, pillTime, refusedRunWords } from "#app/lib/run/words.ts";

import { secondsSince } from "#app/state/clock.ts";
import { engine, isolated } from "#app/state/engine.ts";
import { showPhone } from "#app/state/layout.ts";
import { showToast } from "#app/state/notices.ts";

import { canSave, save, selection } from "#app/controllers/documents.ts";
import { runFile, runSelection } from "#app/controllers/editor-commands.ts";
import * as eng from "#app/controllers/engine.ts";
import type { RunButton } from "#app/controllers/run-buttons.ts";
import { BREAK_LABELS, breakButton, RUN_LABELS, runButton } from "#app/controllers/run-buttons.ts";
import { activeRunRefusal } from "#app/controllers/runnable.ts";
import { startEngine } from "#app/controllers/start.ts";

import { Icon, Key, Labels, modShortcut } from "#app/ui/controls/Icon.tsx";
import { UnsavedDot } from "#app/ui/controls/UnsavedDot.tsx";
import { ignoreHeldEnter } from "#app/ui/focus/keys.ts";

const controlClass = () => (otherTab(engine.value) ? "run-ctl unseen" : "run-ctl");

// what a screen reader hears
const NAME: Partial<Record<string, string>> = {
  "Starting…": "Starting… Run is not available until the engine is ready",
  "Not started": "Not started: the engine didn't start, so Run is not available",
  "Break (reset)": "Break (reset): Break resets the engine on this page",
};

function pressRun(run: RunButton, go: () => void) {
  if (run.busy) return;
  if (run.disabled) {
    const words = run.reason ?? refusedRunWords(engine.value.s);
    if (words) showToast(words, "error");
  } else if (run.start) {
    startEngine();
  } else {
    go();
  }
}

const pressBreak = () => {
  if (engine.value.s === "waiting") {
    eng.reset();
  } else {
    eng.breakRun();
  }
};

function unavailable(reason: string): string {
  return `Run is not available: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`;
}

export function RunControls() {
  const run = runButton(engine.value, activeRunRefusal.value);
  const brk = breakButton(engine.value, isolated.value);
  const sel = selection.value;
  const usable = !run.disabled && !run.busy && !run.start;

  // new elements for each label: one vnode cannot be placed twice
  const play = () => <Icon name="play" />;
  const stop = () => <Icon name="stop" />;
  const enter = () => <Key mod k="↩" />;
  const keyS = () => <Key mod k="S" />;
  return (
    <>
      {/* aria-disabled, never disabled: "Start engine" keeps the focus, so a second Enter can't reach Break */}
      <button
        type="button"
        class={`btn primary ${controlClass()}${run.busy || run.disabled ? " off" : ""}`}
        aria-label={run.reason ? unavailable(run.reason) : NAME[run.label]}
        title={run.reason}
        aria-disabled={run.busy || run.disabled || undefined}
        aria-keyshortcuts={(usable && !sel) || (run.start && !run.disabled) ? modShortcut("Enter") : undefined}
        onKeyDown={ignoreHeldEnter}
        onClick={() => pressRun(run, () => runFile())}
      >
        <Labels
          at={usable && !sel ? 0 : 1 + RUN_LABELS.indexOf(run.label)}
          labels={[
            <>
              {play()}Run{enter()}
            </>,
            ...RUN_LABELS.map((l) => (
              <>
                {play()}
                {l}
              </>
            )),
          ]}
        />
      </button>
      <button
        type="button"
        class={`btn ${controlClass()}`}
        disabled={!usable || !sel}
        title={run.reason}
        aria-keyshortcuts={usable && sel ? modShortcut("Enter") : undefined}
        onClick={runSelection}
      >
        <Labels at={usable && sel ? 0 : 1} labels={[<>Run selection{enter()}</>, "Run selection"]} />
      </button>
      <button
        type="button"
        class={`btn stop ${controlClass()}${brk.live ? " live" : ""}`}
        disabled={brk.disabled}
        aria-label={NAME[brk.label]}
        onClick={pressBreak}
      >
        <Labels
          at={BREAK_LABELS.indexOf(brk.label)}
          labels={BREAK_LABELS.map((l) => (
            <>
              {stop()}
              {l}
            </>
          ))}
        />
      </button>
      <button
        type="button"
        class={`btn ${controlClass()}${canSave.value ? "" : " off"}`}
        // not `disabled`: a Save that works turns the button off under the focus
        aria-disabled={!canSave.value || undefined}
        title={canSave.value ? undefined : "No changes to save"}
        aria-keyshortcuts={modShortcut("S")}
        onKeyDown={ignoreHeldEnter}
        onClick={() => {
          if (canSave.value) void save();
        }}
      >
        <Labels
          at={canSave.value ? 0 : 1}
          labels={[
            <>
              Save
              <UnsavedDot />
              {keyS()}
            </>,
            <>Save{keyS()}</>,
          ]}
        />
      </button>
    </>
  );
}

/** Break takes Run's place while a run is on. */
export function PhoneRun() {
  const st = engine.value;
  const running = runOn(st);
  const run = runButton(engine.value, activeRunRefusal.value);
  const brk = breakButton(engine.value, isolated.value);
  const sel = running ? null : selection.value;
  const range = sel && !run.disabled && !run.start ? (sel[0] === sel[1] ? `${sel[0]}` : `${sel[0]}–${sel[1]}`) : null;
  const time = running ? pillTime(secondsSince(st.t0)) : "";

  const all = [
    ...RUN_LABELS.map((l) => (
      <>
        <Icon name="play" />
        {l}
      </>
    )),
    <>
      <Icon name="play" />
      Run 8888–8888
    </>,
    ...BREAK_LABELS.map((l) => (
      <>
        <Icon name="stop" />
        {l}
        {l.startsWith("Break") && <span class="pill-time">{time}</span>}
      </>
    )),
    <>
      <Icon name="play" />
      Run {range}
    </>,
    <>
      <Icon name="stop" />
      Break (reset)<span class="pill-time">{PILL_WIDEST}</span>
    </>,
  ];

  if (running) {
    return (
      <button
        type="button"
        class={`btn stop${brk.live ? " live" : ""} pill ${controlClass()}`}
        disabled={brk.disabled}
        aria-label={NAME[brk.label] ?? brk.label}
        // the Run button's node: the held Enter that ran the file must not press Break
        onKeyDown={ignoreHeldEnter}
        onClick={() => {
          if (Date.now() - st.t0 < BREAK_GUARD_MS) return;
          pressBreak();
          showPhone("log");
        }}
      >
        <Labels at={RUN_LABELS.length + 1 + BREAK_LABELS.indexOf(brk.label)} labels={all} />
      </button>
    );
  }

  const name = run.reason
    ? unavailable(run.reason)
    : !range
      ? NAME[run.label]
      : range.includes("–")
        ? `Run lines ${range}`
        : `Run line ${range}`;
  return (
    <button
      type="button"
      class={`btn primary ${controlClass()}${run.disabled ? " off" : ""}`}
      aria-label={name}
      title={run.reason}
      aria-disabled={run.disabled || undefined}
      onKeyDown={ignoreHeldEnter}
      onClick={() => pressRun(run, () => (sel ? runSelection() : runFile()))}
    >
      <Labels at={range ? all.length - 2 : RUN_LABELS.indexOf(run.label)} labels={all} />
    </button>
  );
}
