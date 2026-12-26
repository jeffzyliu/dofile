// The command line is one line, so pasted lines run in turn, as if each were typed and run with Enter.
import { opensEndBlock, withoutStrings } from "./align.ts";

function opensComment(line: string): boolean {
  const text = withoutStrings(line);
  let depth = 0;

  for (let i = 0; i < text.length; i++) {
    if (text.startsWith("/*", i)) {
      depth++;
      i++;
    } else if (depth && text.startsWith("*/", i)) {
      depth--;
      i++;
    } else if (!depth && text.startsWith("//", i)) {
      break;
    }
  }
  return depth > 0;
}

/**
 * Null: an ordinary paste. `before` and `after`, the field's text around the cursor, join the first and the last line.
 */
export function pastedLines(before: string, pasted: string, after: string): string[] | null {
  // one copied line often ends in a line break, and is still an ordinary paste
  const text = pasted.replace(/[\r\n]+$/, "");
  if (!/[\r\n]/.test(text)) return null;
  return `${before}${text}${after}`.split(/\r\n|\r|\n/).filter((l) => l.trim() !== "");
}

/** `done`: the rc, "taken" when another tab took the engine, or "break" when Break was pressed and the rc is still 0. */
export type RunOne = (
  line: string,
) => { how: "started"; done: Promise<number | "taken" | "break"> } | { how: "refused" };

/** `ran` counts a line that ended in an error. */
export interface InTurn {
  total: number;
  ran: number;
  // `line` is 1-based
  stop: null | { line: number; why: "refused" | "error" | "block" | "taken" | "break"; rc?: number };
}

/** Such a line cannot run on its own, and a pasted comment around `drop _all` would run it. */
export const opensBlock = (line: string) =>
  /\{\s*$/.test(line) || line.includes("///") || opensEndBlock(line) || opensComment(line);

export async function runInTurn(lines: readonly string[], runOne: RunOne): Promise<InTurn> {
  for (let i = 0; i < lines.length; i++) {
    if (opensBlock(lines[i])) return { total: lines.length, ran: i, stop: { line: i + 1, why: "block" } };
    const one = runOne(lines[i]);
    if (one.how !== "started") return { total: lines.length, ran: i, stop: { line: i + 1, why: one.how } };
    const rc = await one.done;
    if (typeof rc === "string") return { total: lines.length, ran: i + 1, stop: { line: i + 1, why: rc } };
    if (rc !== 0) return { total: lines.length, ran: i + 1, stop: { line: i + 1, why: "error", rc } };
  }
  return { total: lines.length, ran: lines.length, stop: null };
}

export function inTurnWords(r: InTurn): string | null {
  if (!r.stop) return null;
  const left = r.total - r.ran;
  if (left <= 0) return null;
  const lines = `${left} of ${r.total} pasted lines`;
  if (r.stop.why === "error") return `${lines} not run: line ${r.stop.line} ended with r(${r.stop.rc})`;
  if (r.stop.why === "refused") return `${lines} not run: the engine can't take a command now`;
  if (r.stop.why === "break") return `${lines} not run: Break was pressed during line ${r.stop.line}`;
  if (r.stop.why === "taken") return `${lines} not run: another tab took over the engine during line ${r.stop.line}`;

  return `${lines} not run: line ${r.stop.line} can't be run from the command line; run it from the editor`;
}
