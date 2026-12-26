// Finds where each line of a run's code is echoed in its log, so that graph links and notes can go after it. Echoes
// carry no line numbers, so the log and the code are walked side by side. A line it cannot be sure of gets none: a link
// in the wrong place is worse than one at the run's end.
import { baseName } from "#app/lib/files/tree.ts";
import type { LogLine } from "#app/lib/log/classify.ts";

const BODY = /^\s+\d+\. ?/;
// capture, quietly and noisily, abbreviated too
const PREFIX = /^(cap(?:t|tu|tur|ture)?|qui(?:e|et|etl|etly)?|n(?:o|oi|ois|oisi|oisil|oisily)?)(?:\s*:\s*|\s+)/;

/** `shown`: its echoes show (no prefix, or noisily the last). `any`: it had a prefix. */
function splitPrefixes(command: string): { rest: string; shown: boolean; any: boolean } {
  let rest = command.trim();
  let shown = true;
  let any = false;
  for (let m = PREFIX.exec(rest); m; m = PREFIX.exec(rest)) {
    shown = m[1][0] === "n";
    any = true;
    rest = rest.slice(m[0].length);
  }
  return { rest, shown, any };
}

function parseDo(command: string): { arg: string; shown: boolean } | null {
  const { rest, shown } = splitPrefixes(command);
  const m = /^(?:do|include)\s+(.+)$/.exec(rest);
  return m ? { arg: m[1], shown } : null;
}
const opens = (command: string) => parseDo(command)?.shown === true;

const PROGRAM = /^pr(?:o|og|ogr|ogra|ogram)?\s+(?:de(?:f|fi|fin|fine)?\s+)?(?!(?:drop|dir|list)\b)[A-Za-z_]/;
const MATA = /^mata\s*:?\s*$/;
const LOOP = /^(?:foreach|forv(?:a|al|alu|alue|alues)?|while)\b/;
// a brace in a macro's text opens no block
const MACRO = /^(?:loc(?:a|al)?|gl(?:o|ob|oba|obal)?)\s/;

/**
 * Per code line. `skip`: it may have no echo (empty, or a block comment). `inside`: a block comment from an earlier
 * line goes on, so it is echoed only as a continued `> ` line.
 */
function comments(code: string[]): { skip: boolean[]; inside: boolean[] } {
  let depth = 0;
  const skip: boolean[] = [];
  const inside: boolean[] = [];

  for (const line of code) {
    const open = depth > 0;
    for (let i = 0; i < line.length; i++) {
      if (line.startsWith("/*", i)) {
        depth++;
        i++;
      } else if (depth && line.startsWith("*/", i)) {
        depth--;
        i++;
      }
    }
    skip.push(!line.trim() || open || /^\s*\/\*/.test(line));
    inside.push(open);
  }
  return { skip, inside };
}

/**
 * Per code line. `inside`: in a brace, program or mata block. `silent`: never echoed, as the body of a `quietly {` or
 * `capture {` block is, unless a loop or a program holds it (their lines are echoed as they are read).
 */
function blocks(code: string[]): { inside: boolean[]; silent: boolean[] } {
  const open: ("loop" | "silent" | "other")[] = []; // innermost last
  let ends = 0; // open programs and mata blocks, which close at an `end`
  let comment = false;
  const inside: boolean[] = [];
  const silent: boolean[] = [];

  for (const line of code) {
    inside.push(open.length > 0 || ends > 0);
    silent.push(open.includes("silent"));

    let text = "";
    for (let i = 0; i < line.length; i++) {
      if (comment) {
        if (line.startsWith("*/", i)) {
          comment = false;
          i++;
        }
      } else if (line.startsWith("/*", i)) {
        comment = true;
        i++;
      } else if (line.startsWith("//", i)) break;
      else text += line[i];
    }

    text = withoutStrings(text);
    if (/^\s*\*/.test(text)) text = "";

    const { rest, shown, any } = splitPrefixes(text);
    if (ends > 0 && /^\s*end\s*$/.test(text)) ends--;
    else if (PROGRAM.test(rest) || MATA.test(rest)) ends++;
    else if (!MACRO.test(rest))
      for (const c of text) {
        if (c === "}") open.pop();
        else if (c === "{")
          open.push(
            LOOP.test(rest)
              ? "loop"
              : any && !shown && rest === "{" && ends === 0 && !open.includes("loop")
                ? "silent"
                : "other",
          );
      }
  }
  return { inside, silent };
}

/** The first index whose value is at least `from`. */
function atLeast(list: readonly number[], from: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] < from) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// compound quotes first, since they may hold plain ones
export const withoutStrings = (line: string) => line.replace(/`"[\s\S]*?"'/g, "").replace(/"[^"]*"/g, "");

/** `mata` on its own opens a block; `mata: x = 1` is one line. */
export const opensEndBlock = (line: string) => {
  const { rest } = splitPrefixes(line.replace(/\s*\/\/.*$/, ""));
  return PROGRAM.test(rest) || MATA.test(rest);
};

/**
 * The code after an echo's `. `, `  2. ` (in a loop or a program) or `> ` (a continued line); null for a line that is
 * no echo.
 */
export function echoText(l: LogLine): string | null {
  if (l.kind !== "echo") return null;
  const t = l.text;
  if (t === "." || t === ">") return "";
  if (t.startsWith(". ") || t.startsWith("> ")) return t.slice(2);
  const m = BODY.exec(t);
  return m ? t.slice(m[0].length) : null;
}

export const inBlocks = (code: string[]): boolean[] => blocks(code).inside;

/** Indices into `lines`, by 1-based code line. A line whose echo is not found is left out. */
export function echoLines(lines: readonly LogLine[], code: string): Map<number, number> {
  const codeLines = code.split(/\r?\n/).map((l) => l.trimEnd());
  const { skip, inside: inComment } = comments(codeLines);
  const { inside: inBlock, silent } = blocks(codeLines);
  const codeCount = codeLines.length;

  // per line, the next one that is surely echoed
  const nextEchoed = new Array<number>(codeCount + 1).fill(codeCount);
  for (let codeAt = codeCount - 1; codeAt >= 0; codeAt--) {
    nextEchoed[codeAt] = skip[codeAt] || silent[codeAt] ? nextEchoed[codeAt + 1] : codeAt;
  }

  // all the code's lines by text, and those the look-ahead may jump to: outside blocks, surely echoed
  const allByText = new Map<string, number[]>();
  const jumpableByText = new Map<string, number[]>();

  const addLine = (byText: Map<string, number[]>, text: string, codeAt: number) => {
    const sameText = byText.get(text);
    if (sameText) {
      sameText.push(codeAt);
    } else {
      byText.set(text, [codeAt]);
    }
  };

  codeLines.forEach((text, codeAt) => {
    addLine(allByText, text, codeAt);
    if (!inBlock[codeAt] && !skip[codeAt] && !silent[codeAt]) addLine(jumpableByText, text, codeAt);
  });

  // per log line: a nested file ends before the next `do` is echoed, so the line may be that file's
  const endComesFirst = new Array<boolean>(lines.length);
  let endSeen = false;
  for (let logAt = lines.length - 1; logAt >= 0; logAt--) {
    endComesFirst[logAt] = endSeen;
    const command = echoText(lines[logAt]);
    if (lines[logAt].text === "end of do-file") {
      endSeen = true;
    } else if (command !== null && opens(command)) {
      endSeen = false;
    }
  }

  const logAtByCode = new Map<number, number>();
  let nextCode = 0;
  let depth = 0; // nested do-files open

  // false while a nested file's echoes may come unannounced: after a `do` in a block, or a nested file's end
  let mayJump = true;

  for (let logAt = 0; logAt < lines.length; logAt++) {
    const command = echoText(lines[logAt]);
    if (depth > 0) {
      if (lines[logAt].text === "end of do-file") {
        depth--;
        // more ends may follow: a `do` in a loop of that file
        if (depth === 0) mayJump = false;
      } else if (command !== null && opens(command)) {
        depth++;
      }
      continue;
    }

    if (command === null) {
      // a file that a block or a program ran just ended
      if (lines[logAt].text === "end of do-file") mayJump = false;
      continue;
    }
    const text = command.trimEnd();
    if (!text.trim()) continue;

    const isDotLine = lines[logAt].text.startsWith(". ");
    if (!mayJump && isDotLine && !opens(command)) {
      // perhaps a nested file's line
      if (endComesFirst[logAt]) continue;
      // back at the top
      mayJump = true;
    }

    // in step: the next line, or a line before it that may be left out but is echoed here
    const isContinued = lines[logAt].text.startsWith(">");
    const echoedAt = nextEchoed[nextCode];
    let codeAt = -1;
    const sameText = allByText.get(text) ?? [];
    for (let slot = atLeast(sameText, nextCode); slot < sameText.length && sameText[slot] <= echoedAt; slot++) {
      const candidate = sameText[slot];
      if (candidate === echoedAt || (!silent[candidate] && (!inComment[candidate] || isContinued))) {
        codeAt = candidate;
        break;
      }
    }

    let jumped = false;
    if (codeAt < 0) {
      const ahead = mayJump && isDotLine ? (jumpableByText.get(text) ?? []) : [];
      const slot = atLeast(ahead, nextCode + 1);
      if (slot >= ahead.length) {
        // in a nested file we did not see open
        if (opens(command)) depth++;
        continue;
      }
      codeAt = ahead[slot];
      jumped = true;
    }

    logAtByCode.set(codeAt + 1, logAt);
    nextCode = codeAt + 1;
    if (!jumped && !inBlock[codeAt]) mayJump = true;
    if (opens(command)) {
      if (inBlock[codeAt]) {
        // its file's echoes come later, or never
        mayJump = false;
      } else {
        depth++;
      }
    }
  }
  return logAtByCode;
}

export function commandEnd(lines: readonly LogLine[], at: number): number {
  let e = at;
  while (lines[e + 1]?.kind === "echo" && lines[e + 1].text.startsWith(">")) e++;
  return e;
}

/** The file a `do` or `include` runs, by the store's name for it; null for another command. */
export function nestedTarget(command: string): string | null {
  const m = parseDo(command);
  if (!m) return null;
  let arg = m.arg.replace(/\s*\/\/.*$/, "").trim();
  const q = /^`"(.*)"'/.exec(arg) ?? /^"([^"]*)"/.exec(arg);
  arg = q ? q[1] : arg.split(/[\s,]/)[0];
  if (!arg) return null;
  arg = arg.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!/\.[^/.]+$/.test(arg)) arg += ".do";
  return arg;
}

/** The same path, else the only one with that file name: the engine finds a path from another computer by its name. */
export function unsavedTarget(target: string, paths: readonly string[]): string | null {
  if (paths.includes(target)) return target;
  const name = baseName(target);
  const same = paths.filter((p) => baseName(p) === name);
  return same.length === 1 ? same[0] : null;
}
