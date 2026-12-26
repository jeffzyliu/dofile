// A phone's "Smart Punctuation" types curly quotes and em dashes, which Stata-syntax code cannot use. Only typed text
// is straightened: a paste, a drop and what was already there stay as they are.

const STRAIGHT: Record<string, string> = {
  "‘": "'",
  "’": "'",
  "“": '"',
  "”": '"',
  "—": "--",
};
const SMART = /[‘’“”—]/g;

export const straighten = (text: string): string => text.replace(SMART, (c) => STRAIGHT[c]);

// insertReplacementText: autocorrect, or a suggestion
export const isTypedInput = (inputType: string): boolean =>
  inputType === "insertText" || inputType === "insertReplacementText";

export function straightenInserted(
  value: string,
  caret: number,
  data: string,
): { value: string; caret: number } | null {
  const fixed = straighten(data);
  // the text just typed ends at the caret, unless the browser did something else
  if (fixed === data || value.slice(caret - data.length, caret) !== data) return null;
  return {
    value: value.slice(0, caret - data.length) + fixed + value.slice(caret),
    caret: caret - data.length + fixed.length,
  };
}
