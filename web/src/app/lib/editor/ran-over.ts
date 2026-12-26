// What a run's version of an open file does to its tab. CodeMirror keeps every line break as "\n", so texts are
// compared in that form, and Save writes the file's own form back.

const BOM = "\uFEFF";

type LineBreak = "\r\n" | "\n";

// shown: replaces only the part that differs, which keeps the caret, the selection and the undo history.
// kept: there are unsaved edits, or the run's version is not text, so the editor's text stays.
type RanOver = { t: "same" } | { t: "shown"; from: number; to: number; insert: string } | { t: "kept"; dirty: boolean };

function lineBreakOf(text: string): LineBreak {
  const crlf = text.match(/\r\n/g)?.length ?? 0;
  const lf = (text.match(/\n/g)?.length ?? 0) - crlf;
  return crlf > lf ? "\r\n" : "\n";
}

// The engine reads a BOM as part of the first command (ODT-34), so a do-file saved with one could not run.
const dropsBom = (path: string) => /\.(do|ado)$/i.test(path);

export const editorText = (text: string) => (text.startsWith(BOM) ? text.slice(1) : text).replace(/\r\n?/g, "\n");

export type FileForm = { br: LineBreak; bom: boolean };

export const formOf = (text: string): FileForm => ({ br: lineBreakOf(text), bom: text.startsWith(BOM) });

export const savedForm = (form: FileForm, path: string): FileForm =>
  form.bom && dropsBom(path) ? { ...form, bom: false } : form;

export function fileText(doc: string, form: FileForm, path: string) {
  const f = savedForm(form, path);
  return (f.bom ? BOM : "") + (f.br === "\n" ? doc : doc.replace(/\n/g, "\r\n"));
}

/** `saved` and `text`, the run's version, are null when they are not text. */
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
