/**
 * The key belongs to an input method (Japanese, Chinese, ...), which is still building a word. Safari sends the Enter
 * that ends the word after compositionend, so there only keyCode 229 tells.
 */
export const isComposingKey = (e: { isComposing: boolean; keyCode: number }): boolean =>
  e.isComposing || e.keyCode === 229;
