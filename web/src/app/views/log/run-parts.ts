// One run's text as the parts the log draws: its lines by kind, then what goes after them (graph links, notes, Go to
// line, the end notes). LogParts.tsx draws them.

import type { Graph, LogItem, RunHead } from "#app/types.ts";

import { baseName } from "#app/lib/files/tree.ts";
import type { GrowingText, LineKind } from "#app/lib/log/classify.ts";
import { growText, noText, RC, runError } from "#app/lib/log/classify.ts";
import { jumpLine } from "#app/lib/run/words.ts";

import { commandEnd, echoLines, echoText, nestedTarget, unsavedTarget } from "./align.ts";
import { noteFor } from "./notes.ts";

const PHONE_COLUMNS = 48; // about what a phone's log shows across; a wider block of output says it scrolls sideways

const BLOCK_LINES = 100;

/** Some lines' parts, and what they were made from beside the lines. */
interface Block {
  from: number;
  to: number; // the line after its last
  widestBefore: number;
  widestAfter: number; // the longest line of the output it ends in, which the next block may continue
  marks: string;
  parts: RunPart[];
}
interface Drawn {
  phone: boolean;
  mac: boolean;
  code: string | undefined;
  graphs: readonly Graph[];
  blocks: Block[];
  parts: RunPart[][];
}
/** One run's text, kept from one item to the next while the run streams. */
interface RunText {
  item: TextItem;
  growing: GrowingText;
  sameLines: number; // the lines before this one are as they were when `drawn` was made
  drawn: Drawn | null;
  echoes: { code: string; echoes: Map<number, number> } | null; // align.ts, for the code
}

// by text item: an item is replaced when it changes
const runTexts = new WeakMap<TextItem, RunText>();
// the run in progress, whose next item is this one's text and more
const streaming: { runText: RunText | null } = { runText: null };

function runTextOf(item: TextItem): RunText {
  const known = runTexts.get(item);
  if (known) return known;

  let runText: RunText;
  const last = streaming.runText;
  if (last && last.item.runId === item.runId && item.text.startsWith(last.growing.text)) {
    runText = last;
    runTexts.delete(runText.item);
    runText.sameLines = Math.min(runText.sameLines, growText(runText.growing, item.text));
    runText.item = item;
    runText.echoes = null;
  } else {
    runText = { item, growing: noText(), sameLines: 0, drawn: null, echoes: null };
    growText(runText.growing, item.text);
  }

  runTexts.set(item, runText);
  streaming.runText = item.streaming ? runText : null;
  return runText;
}

function echoesOf(runText: RunText, code: string) {
  if (runText.echoes?.code !== code) runText.echoes = { code, echoes: echoLines(runText.growing.lines, code) };
  return runText.echoes.echoes;
}

/** The unsaved file that `command` runs, or null. */
function unsavedRun(command: string | null, unsaved: readonly string[]): string | null {
  const target = command === null ? null : nestedTarget(command);
  return target ? unsavedTarget(target, unsaved) : null;
}

const keyOf = (p: RunPart) => (p.t === "space" ? "" : p.key);

/** A phone's hint block is one span: its lines' pieces, each after a space or a line break. */
type ExplainPiece = { before: "" | "space" | "br"; text: string };

export type TextItem = Extract<LogItem, { t: "text" }>;

/** `key` identifies a part within its run's parts. */
export type RunPart =
  | { t: "line"; key: number; kind: LineKind; text: string }
  | { t: "explain"; key: string; pieces: ExplainPiece[] }
  | { t: "space"; text: string }
  | { t: "graph"; key: string; graph: Graph }
  | { t: "unsaved"; key: string; text: string }
  | { t: "jump"; key: string; line: number; path?: string }
  | { t: "wide"; key: string }
  | { t: "stopped"; key: string; text: string; jump: { line: number; path?: string } | null }
  | { t: "endnote"; key: string; text: string };

export type RunPartsInput = {
  /** The run-head before this text, or null for a command typed in the command line. */
  head: RunHead | null;
  phone: boolean;
  graphs: readonly Graph[];
  /** Whether a key chip says ⌘ (true) or Ctrl. */
  mac: boolean;
  /** The code a run sent, by its head (controllers/editor-commands.ts codeOf). */
  sentCode: (run: RunHead) => string | undefined;
};

/** One run's text, with what goes after its lines, in blocks of lines: LogView draws the parts in the log's order, so
 *  every match of Find is numbered as it is shown. A block whose parts are the same as at the last call is the same
 *  array, so the view draws only the others.
 *  @param item - the text item, replaced by a new object whenever its text changes (the caches key on it).
 */
export function runParts(item: TextItem, input: RunPartsInput): RunPart[][] {
  const { head, phone, mac, sentCode } = input;
  const runText = runTextOf(item);
  const { lines } = runText.growing;

  // the code it sent: kept by the editor (codeOf); a command's is its one echo
  const code = head ? sentCode(head) : lines.find((l) => l.kind === "echo")?.text.replace(/^\. ?/, "");
  const graphs = input.graphs.filter((g) => g.from === "run" && g.runId === item.runId);
  const last = runText.drawn;
  const drawn = last?.phone === phone && last.mac === mac && last.code === code ? last : null;
  const isUnchanged = runText.sameLines === Number.POSITIVE_INFINITY;
  if (drawn && isUnchanged && drawn.graphs.length === graphs.length && drawn.graphs.every((g, i) => g === graphs[i]))
    return drawn.parts;

  const after = new Map<number, RunPart[]>();
  const addAfter = (at: number, part: RunPart) => after.set(at, [...(after.get(at) ?? []), part]);
  const lastLine = lines.length - (lines.at(-1)?.text === "" ? 2 : 1); // the last line with text

  // the walk reads the whole log, so only for a run with something to place
  const unsaved = item.unsaved ?? [];
  const hasNote = unsaved.length > 0 && code?.split("\n").some((l) => unsavedRun(l, unsaved) !== null);
  const echoes = code !== undefined && (graphs.length || hasNote) ? echoesOf(runText, code) : new Map<number, number>();
  for (const g of graphs) {
    const at = g.line != null ? echoes.get(g.line) : undefined;
    addAfter(at === undefined ? lastLine : commandEnd(lines, at), { t: "graph", key: `g${g.n}`, graph: g });
  }

  // one note per `do` line of the code, after its echo: a loop's body is echoed once however many passes run the file
  if (hasNote) {
    for (const at of echoes.values()) {
      // the echo in any of its forms: `. do x`, a loop's or program's `  2. do x`
      const file = unsavedRun(echoText(lines[at]), unsaved);
      if (!file) continue;
      const name = baseName(file);
      const saveWords = phone ? "the file name's menu › Save" : `${mac ? "⌘" : "Ctrl"} S`;
      addAfter(commandEnd(lines, at), {
        t: "unsaved",
        key: `u${at}`,
        text: `Note: ${name} has unsaved edits in the editor; do runs the saved file. Save it (${saveWords}) to run your edits.`,
      });
    }
  }

  const end = item.end;
  const jumpTo = end ? jumpLine(end) : null;
  let rcAt = -1; // the r(N); the jump goes beside
  if (end && end.rc !== 1 && jumpTo !== null) {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].kind === "err" && RC.test(lines[i].text)) {
        rcAt = i;
        break;
      }
    }
  }

  /** What goes after the lines from `from` to before `to`, as text to compare. */
  const marksIn = (from: number, to: number) => {
    const isIn = (at: number) => at >= from && at < to;
    const keys = [...after].filter(([at]) => isIn(at)).flatMap(([at, parts]) => parts.map((p) => `${at} ${keyOf(p)}`));
    if (isIn(rcAt)) keys.push(`${rcAt} jump ${jumpTo} ${end!.path}`);
    return keys.join("\n");
  };

  /** The parts of the lines from `from`, with the longest line of the output they may continue. */
  const makeBlock = (from: number, widestBefore: number): Block => {
    let to = Math.min(from + BLOCK_LINES, lines.length);
    while (lines[to]?.kind === "hint") to++; // a phone's hint block is one part

    const out: RunPart[] = [];
    let explain: ExplainPiece[] | null = null; // a phone's hint block in progress
    let widest = widestBefore;
    for (let i = from; i < to; i++) {
      const l = lines[i];
      const isLast = i === lines.length - 1;
      if (isLast && l.text === "" && !after.has(i)) continue; // the text's own last line break

      if (phone && l.kind === "hint") {
        explain ??= [];
        const text = l.text.replace(/^\s*(→ )?/, "");
        const before = !explain.length ? "" : /^(How to fix:|Learn more:)/.test(text) ? "br" : "space";
        explain.push({ before, text });
        if (lines[i + 1]?.kind !== "hint") {
          out.push({ t: "explain", key: `h${i}`, pieces: explain });
          explain = null;
        }
        continue;
      }

      if (l.kind === "out") widest = Math.max(widest, l.text.length);
      out.push({ t: "line", key: i, kind: l.kind, text: l.text });
      if (i === rcAt) out.push({ t: "space", text: "  " }, { t: "jump", key: "jump", line: jumpTo!, path: end!.path });
      if (!isLast) out.push({ t: "space", text: "\n" });
      if (phone && widest > PHONE_COLUMNS && lines[i + 1]?.kind !== "out") {
        out.push({ t: "wide", key: `w${i}` });
        widest = 0;
      } else if (lines[i + 1]?.kind !== "out") {
        widest = 0;
      }

      const extra = after.get(i);
      if (extra) {
        if (isLast) out.push({ t: "space", text: "\n" });
        for (const part of extra) out.push(part, { t: "space", text: "\n" });
      }
    }
    return { from, to, widestBefore, widestAfter: widest, marks: marksIn(from, to), parts: out };
  };

  // a block is kept when its lines, the line after them (a phone's wide-table hint looks at it) and its marks are
  const blocks: Block[] = [];
  for (let from = 0, widest = 0; from < lines.length; ) {
    const old = drawn?.blocks[blocks.length];
    const isKept =
      old?.from === from &&
      old.to < Math.min(runText.sameLines, lines.length) &&
      old.widestBefore === widest &&
      old.marks === marksIn(from, old.to);
    const block = isKept ? old : makeBlock(from, widest);
    blocks.push(block);
    from = block.to;
    widest = block.widestAfter;
  }

  const out = blocks[blocks.length - 1].parts; // after the text
  if (end?.rc === 1) {
    out.push({
      t: "stopped",
      key: "break",
      text:
        end.line !== null && end.kind !== "command"
          ? `Stopped by Break before line ${end.line}. The data is as the last complete command left it.`
          : "Stopped by Break. The data is as the last complete command left it.",
      jump: jumpTo !== null ? { line: jumpTo, path: end.path } : null,
    });
  } else if (jumpTo !== null && rcAt < 0) {
    out.push({ t: "jump", key: "jump", line: jumpTo, path: end!.path }, { t: "space", text: "\n" });
  }

  // the note under the error the run ended with (runError: not one an earlier `capture noisily` caught)
  const note = end && end.rc > 1 ? noteFor(end.rc, runError(lines)) : null;
  if (note) out.push({ t: "endnote", key: "note", text: note });

  if (end?.skipped?.length) {
    const folder = end.skipped.length === 1 ? "Its" : "Their";
    out.push({
      t: "endnote",
      key: "skipped",
      text: `Not kept: ${end.skipped.join(", ")}. ${folder} folder was renamed or deleted during the run.`,
    });
  }

  if (end?.store_error) {
    out.push({
      t: "endnote",
      key: "store",
      text: `The files this run wrote couldn't be kept in this browser: ${end.store_error}`,
    });
  }

  const parts = blocks.map((b) => b.parts);
  runText.drawn = { phone, mac, code, graphs, blocks, parts };
  runText.sameLines = Number.POSITIVE_INFINITY;
  return parts;
}
