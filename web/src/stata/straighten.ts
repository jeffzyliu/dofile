// Straight quotes for typed text: a phone's "Smart Punctuation" makes curly quotes and em dashes, which Stata-syntax
// code cannot use. For TYPED text only (`insertText`, `insertReplacementText`): a paste, a drop and text already there
// stay as they are. Pure: no DOM.

/** The characters Smart Punctuation makes, and the text they stand for. The en dash (U+2013) is left alone. */
const STRAIGHT: Record<string, string> = {
  "‘": "'",
  "’": "'",
  "“": '"',
  "”": '"',
  "—": "--",
};
const SMART = /[‘’“”—]/g;

/** `text` with each smart-punctuation character replaced by what was typed for it. */
export const straighten = (text: string): string => text.replace(SMART, (c) => STRAIGHT[c]);

/** True for the `inputType` of an `input` or `beforeinput` event that is typing, or text the keyboard puts in place of
 *  typed text (autocorrect, a suggestion): not a paste (`insertFromPaste`), a drop (`insertFromDrop`), an undo or a
 *  composition. */
export const isTypedInput = (inputType: string): boolean =>
  inputType === "insertText" || inputType === "insertReplacementText";

/**
 * After a field took typed text `data` and the caret is at `caret`: the value and caret with that text straightened,
 * or null when there is nothing to change. Only the text just inserted (the `data.length` characters before the caret)
 * is touched; if the value does not hold `data` there (the browser did something else), nothing is.
 */
export function straightenInserted(
  value: string,
  caret: number,
  data: string,
): { value: string; caret: number } | null {
  const fixed = straighten(data);
  if (fixed === data || value.slice(caret - data.length, caret) !== data) return null;
  return {
    value: value.slice(0, caret - data.length) + fixed + value.slice(caret),
    caret: caret - data.length + fixed.length,
  };
}
