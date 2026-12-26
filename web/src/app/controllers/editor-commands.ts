// What the rest of the page asks of the editor. Editor.tsx fills these in when it mounts; until then they do nothing.

import { signal } from "@preact/signals-core";

import type { RunHead } from "#app/types.ts";

/** The code each run sent: the log needs it to put a graph after the line that drew it. */
export const codeOf = new WeakMap<RunHead, string>();

export const editorAsked = signal<{ path: string; line: number } | null>(null);

/** Call through the object: a destructured function stays the one that does nothing. */
export const editorCommands = {
  runFile(_path?: string) {},
  runSelection() {},

  goToLine(_line: number, _path?: string) {}, // 1-based
};
