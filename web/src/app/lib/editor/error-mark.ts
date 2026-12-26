// The red mark on a file's line belongs to that file's last run: a command, or a run of another file, leaves it alone.

import type { ChangeSet, Text } from "@codemirror/state";
import { MapMode } from "@codemirror/state";

import type { LastRun, RunHead } from "#app/types.ts";

const NOTHING: MarkChange = { clear: null, set: null };

export interface MarkChange {
  clear: null | "all" | string; // a string: one file's path
  set: null | { path: string; line: number };
}

export function onRunStart(run: RunHead): MarkChange {
  return run.kind !== "command" && run.path ? { clear: run.path, set: null } : NOTHING;
}

export function onLastRun(r: LastRun | null): MarkChange {
  if (!r) return { clear: "all", set: null };
  if (r.kind === "command" || !r.path) return NOTHING;
  // rc 1 is Break, not an error
  const error = r.rc !== 0 && r.rc !== 1 && r.line !== null;
  return { clear: r.path, set: error ? { path: r.path, line: r.line! } : null };
}

export function lineDeleted(changes: ChangeSet, doc: Text, from: number): boolean {
  const line = doc.lineAt(from);
  if (line.length === 0) {
    // an empty line is only its line break: its own, or, for the last line, the one before
    const at = line.to < doc.length ? line.to : line.from - 1;
    return at >= 0 && changes.mapPos(at, 1, MapMode.TrackAfter) === null;
  }
  return (
    changes.mapPos(line.from, 1, MapMode.TrackAfter) === null &&
    changes.mapPos(line.to, -1, MapMode.TrackBefore) === null
  );
}
