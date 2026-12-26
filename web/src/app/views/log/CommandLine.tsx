import { signal } from "@preact/signals-core";
import { useRef } from "preact/hooks";

import { takesRun } from "#app/lib/engine/predicates.ts";
import { refusedRunWords } from "#app/lib/run/words.ts";
import { isTypedInput, straightenInserted } from "#stata/straighten.ts";

import { engine } from "#app/state/engine.ts";
import { isPhone } from "#app/state/layout.ts";
import { showToast } from "#app/state/notices.ts";
import { history } from "#app/state/run.ts";

import { runCommand } from "#app/controllers/run.ts";
import { startEngine, startHint, startOffer } from "#app/controllers/start.ts";

import { Icon } from "#app/ui/controls/Icon.tsx";
import { ignoreHeldEnter } from "#app/ui/focus/keys.ts";

import { inTurnWords, runInTurn } from "./paste.ts";
import { pastePlan, putBack, runOne } from "./paste-run.ts";

// a signal, since the pane may be drawn again when the layout changes
const field = signal("");
const recalled = {
  index: -1, // -1: the text being typed
  typed: "", // what was being typed before ↑
};

async function runPasted(lines: string[]) {
  const r = await runInTurn(lines, runOne);
  const back = putBack(lines, r, field.value);
  if (back !== null) field.value = back;
  const words = inTurnWords(r);
  if (words) showToast(words, "error");
}

function sayRefused() {
  const words = refusedRunWords(engine.value.s);
  if (words) showToast(words, "error");
}

function submit() {
  if (runCommand(field.value).how === "started") {
    field.value = "";
    recalled.index = -1;
  } else if (field.value.trim()) {
    sayRefused();
  }
}

export function CommandLine() {
  const input = useRef<HTMLInputElement>(null);
  const phone = isPhone.value;

  // null: there is an engine, or one on its way
  const offer = startOffer(engine.value);

  const busy = offer === null && !takesRun(engine.value);

  const onKey = (e: KeyboardEvent) => {
    const list = history.value;

    if (offer !== null) {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        if (!e.repeat) showToast(startHint(offer), "error");
      }
      return;
    }

    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      if (!e.repeat) submit();
    } else if (e.key === "ArrowUp" && list.length) {
      e.preventDefault();
      if (recalled.index === -1) {
        recalled.typed = field.value;
        recalled.index = list.length;
      }

      recalled.index = Math.max(0, recalled.index - 1);
      field.value = list[recalled.index];
    } else if (e.key === "ArrowDown" && recalled.index !== -1) {
      e.preventDefault();
      recalled.index++;
      if (recalled.index >= list.length) {
        recalled.index = -1;
        field.value = recalled.typed;
      } else {
        field.value = list[recalled.index];
      }
    }
  };

  // Phones turn typed quotes and dashes into curly ones, which Stata-syntax code cannot use. Pasted text is left alone.
  const onInput = (e: Event) => {
    const el = e.currentTarget as HTMLInputElement;
    const ie = e as InputEvent;
    const data = ie.data ?? ie.dataTransfer?.getData("text/plain") ?? "";
    const fixed =
      isTypedInput(ie.inputType) && data ? straightenInserted(el.value, el.selectionStart ?? 0, data) : null;

    if (fixed) {
      el.value = fixed.value;
      el.setSelectionRange(fixed.caret, fixed.caret);
    }

    field.value = el.value;
    recalled.index = -1;
  };

  const keepFocus = (e: Event) => e.preventDefault();

  const onPaste = (e: ClipboardEvent) => {
    const el = e.currentTarget as HTMLInputElement;
    const text = e.clipboardData?.getData("text/plain") ?? "";
    const plan = pastePlan(
      el.value.slice(0, el.selectionStart ?? el.value.length),
      text,
      el.value.slice(el.selectionEnd ?? el.value.length),
    );

    if (plan.do === "ordinary") return;
    e.preventDefault();

    if (plan.do === "refused") {
      showToast(plan.words, "error");
      return;
    }

    field.value = "";
    recalled.index = -1;
    if (plan.lines.length) void runPasted(plan.lines);
  };

  // The browser's own focus scrolls the page up to the field, which iOS does before the page can stop it. So the tap
  // focuses it here, with preventScroll.
  const onTouchEnd = (e: TouchEvent) => {
    const el = input.current;
    if (!el || document.activeElement === el) return;
    e.preventDefault();
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  };

  return (
    <div class="cmdline">
      <span class="prompt" aria-hidden="true">
        .
      </span>
      <input
        ref={input}
        class="field"
        type="text"
        aria-label="Command"
        placeholder={
          offer !== null ? startHint(offer) : phone ? "Type a command" : "Type a command · ↑ ↓ for earlier ones"
        }
        // aria-disabled, not disabled: a disabled field loses the focus, and the state can change while the visitor
        // types
        aria-disabled={offer !== null ? "true" : undefined}
        readOnly={offer !== null}
        autocomplete="off"
        autocapitalize="off"
        // not `autocorrect`: Preact would set the property, a boolean in Safari and Firefox, and "off" would turn it on
        autoCorrect="off"
        spellcheck={false}
        enterKeyHint="go"
        inputMode="text"
        data-1p-ignore
        data-lpignore="true"
        data-form-type="other"
        value={field.value}
        onInput={onInput}
        onKeyDown={onKey}
        onPaste={onPaste}
        onTouchEnd={phone ? onTouchEnd : undefined}
      />
      {offer !== null ? (
        <button
          type="button"
          class={`btn start${phone ? " primary" : ""}${offer === "off" ? " off" : ""}`}
          aria-disabled={offer === "off" ? "true" : undefined}
          onKeyDown={ignoreHeldEnter}
          onClick={() => {
            if (startEngine() === "off") showToast(startHint("off"), "error");
          }}
        >
          Start engine
        </button>
      ) : phone ? (
        // A tap must not take the focus from the field, or the keyboard closes. So the pointer events are cancelled,
        // and the button is never `disabled`: a tap on a disabled button lands on the page.
        <button
          type="button"
          class="send"
          aria-label="Run command"
          aria-disabled={busy || !field.value.trim() ? "true" : undefined}
          onPointerDown={keepFocus}
          onMouseDown={keepFocus}
          onKeyDown={ignoreHeldEnter}
          onClick={() => {
            if (busy) {
              sayRefused();
            } else if (field.value.trim()) {
              submit();
            }

            input.current?.focus({ preventScroll: true });
          }}
        >
          <Icon name="play" />
        </button>
      ) : (
        <button
          type="button"
          class={`btn${busy ? " off" : ""}`}
          aria-disabled={busy ? "true" : undefined}
          onKeyDown={ignoreHeldEnter}
          onClick={() => {
            if (busy) {
              sayRefused();
            } else {
              submit();
            }
          }}
        >
          Run command
        </button>
      )}
    </div>
  );
}
