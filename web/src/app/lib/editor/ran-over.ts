// What a run's version of an open text file does to its tab, and the text the editor compares. CodeMirror keeps every
// line break as "\n", so texts are compared in that form, or a clean tab of a "\r\n" file would never equal its saved
// text. Each open file's form (formOf) is noted when its text is read, and Save writes the editor's text in it
// (fileText). No DOM, so Node tests it.

const BOM = "\uFEFF";

/** `text` as the editor holds it: line breaks "\n" ("\r\n" and "\r" as "\n"), and no leading BOM, which neither Run nor
 *  the comparisons then see. */
export const editorText = (text: string) => (text.startsWith(BOM) ? text.slice(1) : text).replace(/\r\n?/g, "\n");

export type LineBreak = "\r\n" | "\n";

/** The line break a file's text uses: "\r\n" when it has more "\r\n" than lone "\n", else "\n" (a tie, an empty file, a
 *  file with no line break). A lone "\r" (old Mac) is not counted, so a file of those is "\n". */
export function lineBreakOf(text: string): LineBreak {
  const crlf = text.match(/\r\n/g)?.length ?? 0;
  const lf = (text.match(/\n/g)?.length ?? 0) - crlf;
  return crlf > lf ? "\r\n" : "\n";
}

/** How a file is written: its line break and whether it starts with a BOM. */
export type FileForm = { br: LineBreak; bom: boolean };
/** A new or empty file's form. */
export const PLAIN: FileForm = { br: "\n", bom: false };

/** The form of a file's text, decoded with its BOM kept (controllers/file-open.ts decodeText(bytes, true)). A file with both kinds
 *  of line break takes the more common one on its first Save. */
export const formOf = (text: string): FileForm => ({ br: lineBreakOf(text), bom: text.startsWith(BOM) });

/** Whether a file of this name is written without its BOM: a do-file or an ado-file (case ignored). The engine reads a
 *  BOM as part of the first command (docs/opendta-issues.md, ODT-34), so a do-file saved here could not run in a nested
 *  `do`. The rule goes by the name it is saved under: a rename keeps the noted BOM, and the new name decides at the
 *  next Save. */
export const dropsBom = (path: string) => /\.(do|ado)$/i.test(path);

/** The form the file `path` is written in: `form`, without the BOM for a do-file (dropsBom). After a Save it is the
 *  file's noted form, as the store now has it. */
export const savedForm = (form: FileForm, path: string): FileForm =>
  form.bom && dropsBom(path) ? { ...form, bom: false } : form;

/** The editor's text (line breaks "\n", no BOM) as the file `path` is written, in the form `form` (savedForm). */
export function fileText(doc: string, form: FileForm, path: string) {
  const f = savedForm(form, path);
  return (f.bom ? BOM : "") + (f.br === "\n" ? doc : doc.replace(/\n/g, "\r\n"));
}

/** What the tab does with a run's version:
 *  - same: the run wrote the saved text again; nothing changes;
 *  - shown: no unsaved edits; the document changes from `from` to `to` into `insert` (one change where the two differ,
 *    so the caret, the selection and the undo history are kept), and the tab stays clean;
 *  - kept: unsaved edits, or a version that is not text; the editor keeps its text and takes the run's version as the
 *    saved one; `dirty`: whether the two differ (not when the run wrote the editor's own text). */
export type RanOver =
  | { t: "same" }
  | { t: "shown"; from: number; to: number; insert: string }
  | { t: "kept"; dirty: boolean };

/** `doc`: the editor's text; `saved`: the saved text in the editor's form (null when the store's version is not text);
 *  `text`: the run's version as the store has it, or null when it is not text. */
export function followRun(doc: string, saved: string | null, text: string | null): RanOver {
  const runText = text === null ? null : editorText(text);
  if (runText !== null && runText === saved) return { t: "same" };
  if (runText === null || doc !== saved) return { t: "kept", dirty: runText === null || doc !== runText };
  let from = 0;
  while (from < doc.length && from < runText.length && doc[from] === runText[from]) from++;
  let end = 0;
  while (
    end < doc.length - from &&
    end < runText.length - from &&
    doc[doc.length - 1 - end] === runText[runText.length - 1 - end]
  )
    end++;
  return { t: "shown", from, to: doc.length - end, insert: runText.slice(from, runText.length - end) };
}
