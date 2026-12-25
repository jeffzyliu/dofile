// What the log draws from its parts (run-parts.ts) and its other items: Find's marks, graph links, `help x` links, Go to
// line.
import type { ComponentChildren, VNode } from "preact";
import { Fragment } from "preact";

import type { Graph } from "#app/types.ts";

import { hintParts } from "#app/lib/log/classify.ts";
import { cardTheme } from "#app/lib/output/card-theme.ts";
import { graphOpenName } from "#app/lib/output/format.ts";
import { refusedRunWords } from "#app/lib/run/words.ts";

import { engine } from "#app/state/engine.ts";
import { isPhone, outputTab } from "#app/state/layout.ts";
import { showToast } from "#app/state/notices.ts";
import { graphs, selectGraph, showFullSize } from "#app/state/run.ts";

import { editorCommands } from "#app/controllers/editor-commands.ts";
import { matches } from "#app/controllers/log-find.ts";
import { runCommand } from "#app/controllers/run.ts";
import { startFirst, startOffer } from "#app/controllers/start.ts";

import { graphSrc } from "#app/ui/controls/GraphCard.tsx";
import { Icon } from "#app/ui/controls/Icon.tsx";
import { ignoreHeldEnter } from "#app/ui/focus/keys.ts";

import type { RunPart } from "./run-parts.ts";

const Jump = ({ line, path }: { line: number; path?: string }) => (
  <button type="button" class="jump" onClick={() => editorCommands.goToLine(line, path)}>
    {`Go to line ${line}`}
  </button>
);

/** A hint's `help x` link: it runs the command. With no engine it is off, aria-disabled and `.off`, still focusable,
 *  and a press only says why in a toast. While a run or a start is on, the command is refused and the toast says why. A
 *  held Enter's repeats are ignored (ui/focus/keys.ts), so the toast shows once and `help x` is not run again when the engine
 *  is free. */
function HelpLink({ command, children }: { command: string; children: ComponentChildren }) {
  const offer = startOffer(engine.value);
  const off = offer !== null;
  return (
    <button
      type="button"
      class={`help-link${off ? " off" : ""}`}
      aria-disabled={off ? "true" : undefined}
      onKeyDown={ignoreHeldEnter}
      onClick={() => {
        if (offer !== null) showToast(startFirst(offer, `see ${command}`), "error");
        else if (runCommand(command).how === "refused") {
          const words = refusedRunWords(engine.value.s);
          if (words) showToast(words, "error");
        }
      }}
    >
      {children}
    </button>
  );
}

/** A hint line: its bold words and its `help x` link. */
const hintLine = (text: string, m: Marker) =>
  hintParts(text).map((p, i) =>
    p.t === "bold" ? (
      <b key={i}>{markMatches(p.text, m)}</b>
    ) : p.t === "help" ? (
      <HelpLink key={i} command={p.text}>
        {markMatches(p.text, m)}
      </HelpLink>
    ) : (
      markMatches(p.text, m)
    ),
  );

/** A block of parts as it was last drawn. Preact leaves alone what is under a component's vnode (a Fragment's too, not an
 *  element's) that it is given again. */
interface DrawnBlock {
  vnode: VNode;
  isLast: boolean;
  query: string; // "" when it has no match
  first: number; // its first match's number
  count: number;
  on: number; // the current match, when it is one of its own, else -1
}
const drawnBlocks = new WeakMap<readonly RunPart[], DrawnBlock>();

function drawBlock(parts: readonly RunPart[], key: number, isLast: boolean, m: Marker): VNode {
  const query = m.query && searchedText(parts).includes(m.query.toLowerCase()) ? m.query : "";
  const first = m.n;
  const onIn = (count: number) => (m.at >= first && m.at < first + count ? m.at : -1);

  const old = drawnBlocks.get(parts);
  if (
    old?.isLast === isLast &&
    old.query === query &&
    (!old.count || (old.first === first && old.on === onIn(old.count)))
  ) {
    m.n += old.count;
    return old.vnode;
  }

  const marker = { ...m, query };
  // The browser lays out a run of inline content as one: 100,000 lines took 100 ms a chunk. A box for each block (app.css)
  // keeps the others' layout; the last has none, so what follows a text with no final line break stays on its line.
  const vnode = (
    <Fragment key={key}>
      <span class={isLast ? undefined : "lines"}>{parts.map((p) => drawPart(p, marker))}</span>
    </Fragment>
  );
  m.n = marker.n;
  const count = m.n - first;
  drawnBlocks.set(parts, { vnode, isLast, query, first, count, on: onIn(count) });
  return vnode;
}

const searchedTexts = new WeakMap<readonly RunPart[], string>();
/** What Find searches in a block, in lower case: a query that is not in it has no match there. */
function searchedText(parts: readonly RunPart[]): string {
  let known = searchedTexts.get(parts);
  if (known === undefined) {
    known = parts
      .map((p) => (p.t === "line" ? p.text : p.t === "explain" ? p.pieces.map((x) => x.text).join("\n") : ""))
      .join("\n")
      .toLowerCase();
    searchedTexts.set(parts, known);
  }
  return known;
}

function drawPart(p: RunPart, m: Marker): ComponentChildren {
  switch (p.t) {
    case "line":
      return (
        <span key={p.key} class={p.kind === "out" ? undefined : p.kind}>
          {p.kind === "hint" ? hintLine(p.text, m) : markMatches(p.text, m)}
        </span>
      );
    case "explain":
      return (
        <span key={p.key} class="explain">
          {p.pieces.flatMap((piece, i) => [
            ...(piece.before === "br" ? [<br key={`b${i}`} />] : piece.before === "space" ? [" "] : []),
            ...[hintLine(piece.text, m)].flat(),
          ])}
        </span>
      );
    case "space":
      return p.text;
    case "graph":
      return <GraphLink key={p.key} g={p.graph} />;
    case "unsaved":
      return (
        <span key={p.key} class="warn">
          {p.text}
        </span>
      );
    case "jump":
      return <Jump key={p.key} line={p.line} path={p.path} />;
    case "wide":
      return (
        <span key={p.key} class="hscroll">
          {"← wide table: swipe sideways →"}
        </span>
      );
    case "stopped":
      // the notes at the run's end are blocks that wrap (.endnote), so a long one and its "Go to line" stay in the
      // pane; each ends with its line break, which a block's last line does not show, so the log's text keeps its lines
      return (
        <span key={p.key} class="endnote">
          <span class="note">{p.text}</span>
          {p.jump !== null && "  "}
          {p.jump !== null && <Jump line={p.jump.line} path={p.jump.path} />}
          {"\n"}
        </span>
      );
    case "endnote":
      return (
        <span key={p.key} class="note endnote">
          {p.text}
          {"\n"}
        </span>
      );
  }
}

/** The marks of Find: a counter over the whole render, so each match has its number. */
export type Marker = { n: number; query: string; at: number };

export function markMatches(text: string, m: Marker): ComponentChildren {
  const found = matches(text, m.query);
  if (!found.length) return text;
  const out: ComponentChildren[] = [];
  let last = 0;
  for (const [from, to] of found) {
    out.push(text.slice(last, from));
    const k = m.n++;
    out.push(
      <mark key={k} class={k === m.at ? "on" : undefined} data-find={k}>
        {text.slice(from, to)}
      </mark>,
    );
    last = to;
  }
  out.push(text.slice(last));
  return out;
}

export function GraphLink({ g }: { g: Graph }) {
  const all = graphs.value;
  if (isPhone.value)
    return (
      <button
        type="button"
        class="inline-graph"
        data-theme={cardTheme(g)}
        aria-label={graphOpenName(g, all)}
        onClick={() => {
          selectGraph(g.n);
          showFullSize();
        }}
      >
        <img src={graphSrc(g)} alt="" />
      </button>
    );
  return (
    <button
      type="button"
      class="glink"
      onClick={() => {
        selectGraph(g.n);
        outputTab.value = "graph";
      }}
    >
      <Icon name="graph" />
      {`graph ${g.n}`}
    </button>
  );
}

/** The blocks of one run's parts (run-parts.ts), drawn in order: a plain function that LogView calls, not a component,
 *  so every match of Find is numbered while LogView renders and counted before FindBar uses the count (a child component
 *  would render after LogView had read it). */
export const drawRunParts = (blocks: readonly (readonly RunPart[])[], m: Marker): ComponentChildren =>
  blocks.map((parts, i) => drawBlock(parts, i, i === blocks.length - 1, m));
