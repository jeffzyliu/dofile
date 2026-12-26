// The engine sends its log as plain text. The kinds of line are told apart here, for the Log pane and for a .log file
// in the editor alike.

const ECHO = /^\.( |$)/;
const BODY = /^\s+\d+\.( |$)/; // a loop's or a program's body
const MORE = /^>( |$)/; // a continued line (///)
const HINT = /^ {2}→ /;
// what the page's own code adds to a log
const NOTE = [
  /^\(path .* in the working folder\)$/,
  /^\(cd .* (in|ignored: no such folder in) the working folder\)$/,
  /^\(a tempfile lasts one run/,
];
// the head of a `log using` file
const HEADER = /^\s*(name|log|log type|opened on|closed on|Log):\s/;
const RULE = /^-{20,}$/;

function markMessage(out: LogLine[], at: number): number {
  const l = out[at];
  if (l?.kind !== "out" || !l.text.trim() || /^\s/.test(l.text) || l.text === "end of do-file") return -1;
  l.kind = "err";
  return at;
}

type HintPart = { t: "text" | "bold"; text: string } | { t: "help"; text: string };

export const RC = /^r\(\d+\);$/;

export type LineKind = "echo" | "out" | "err" | "hint" | "note";
export interface LogLine {
  kind: LineKind;
  text: string;
}

export function classify(text: string): LogLine[] {
  const growing = noText();
  growText(growing, text);
  return growing.lines;
}

/**
 * A log that is still being printed. The last line may grow, and with it change its kind, so `hintFrom` and `echoed`
 * are as they were before it.
 */
export interface GrowingText {
  text: string;
  lines: LogLine[];
  hintFrom: number; // the first line of the hint being read, or -1
  echoed: boolean; // a command was echoed
  messageAt: number; // the line that the last line, an r(N);, made an error message, or -1
}
export const noText = (): GrowingText => ({ text: "", lines: [], hintFrom: -1, echoed: false, messageAt: -1 });

/** Reads only the last line and the new ones. @returns the index of the first line that may have changed. */
export function growText(growing: GrowingText, text: string): number {
  const out = growing.lines;
  const last = out.pop();
  let changedFrom = out.length;

  if (growing.messageAt >= 0) {
    out[growing.messageAt].kind = "out";
    changedFrom = growing.messageAt;
  }

  const lines = `${last?.text ?? ""}${text.slice(growing.text.length)}`.split("\n");
  let { hintFrom, echoed } = growing;
  let messageAt = -1;
  for (let k = 0; k < lines.length; k++) {
    if (k === lines.length - 1) Object.assign(growing, { hintFrom, echoed });
    const t = lines[k];
    const i = out.length;
    const prev = out[i - 1];

    let kind: LineKind = "out";
    if (ECHO.test(t)) kind = "echo";
    // only under another echo: a row of `list` ("  1. | 3 |") looks the same
    else if ((BODY.test(t) || MORE.test(t)) && prev?.kind === "echo") kind = "echo";
    else if (t === "--Break--" || RC.test(t)) kind = "err";
    else if (HINT.test(t)) kind = "hint";
    else if (hintFrom >= 0 && /^ {4}/.test(t)) kind = "hint";
    else if (NOTE.some((re) => re.test(t))) kind = "note";
    // only before the first command: `log using` prints the same lines as output
    else if (!echoed && (HEADER.test(t) || RULE.test(t))) kind = "note";

    if (kind === "echo") echoed = true;
    if (kind === "hint" && hintFrom < 0) hintFrom = i;

    messageAt = -1;
    if (kind !== "hint") {
      // an error's message is the line above its r(N);, or above the hint between them
      if (RC.test(t)) messageAt = markMessage(out, hintFrom >= 0 ? hintFrom - 1 : i - 1);
      if (messageAt >= 0) changedFrom = Math.min(changedFrom, messageAt);
      hintFrom = -1;
    }
    out.push({ kind, text: t });
  }

  growing.text = text;
  growing.messageAt = messageAt;
  return changedFrom;
}

// the last one: `capture noisily` may have caught an earlier error
export function runError(lines: readonly LogLine[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--)
    if (lines[i].kind === "err" && !RC.test(lines[i].text)) return lines[i].text;
  return null;
}

export function hintParts(line: string): HintPart[] {
  const parts: HintPart[] = [];
  const m = /^(\s*(?:→ )?)(How to fix:|Learn more:)(.*)$/.exec(line);
  if (!m) return [{ t: "text", text: line }];
  parts.push({ t: "text", text: m[1] }, { t: "bold", text: m[2] });
  const help = m[2] === "Learn more:" ? /^(\s+)(help \w+)(.*)$/.exec(m[3]) : null;
  if (help) {
    parts.push({ t: "text", text: help[1] }, { t: "help", text: help[2] });
    if (help[3]) parts.push({ t: "text", text: help[3] });
  } else parts.push({ t: "text", text: m[3] });
  return parts;
}

export const plainLog = (items: readonly { t: string; text?: string }[]) =>
  items
    .filter((i) => i.t === "text")
    .map((i) => i.text ?? "")
    .join("");
