import type { ReadonlySignal } from "@preact/signals-core";
import { computed, signal } from "@preact/signals-core";

import type { BrowseRows, DataSummary, Graph, LastRun, LogItem, Macros, Memory, Results, RunHead } from "#app/types.ts";

import { movedPath, within } from "#app/lib/files/paths.ts";

// The graph's own number, not its place: old graphs drop off the front of the list. null: the newest.
const pickedGraph = signal<number | null>(null);
const fullSizeOpen = signal(false);

export const runWriter = {
  log: signal<LogItem[]>([{ t: "head" }]),
  lastRun: signal<LastRun | null>(null),
  // The run in progress, under its file's name now: the engine's state keeps the name it was sent with.
  runningHead: signal<RunHead | null>(null),
  engineRuns: signal(0), // on the engine now live: 0 again after a reset
  history: signal<string[]>([]),
  // from here to `memory`, null when the engine is gone
  results: signal<Results | null>(null),
  macros: signal<Macros | null>(null),
  data: signal<DataSummary | null>(null),
  rows: signal<BrowseRows | null>(null),
  memory: signal<Memory | null>(null),
  graphs: signal<Graph[]>([]),
};
/** Follows a rename, so "Go to line" opens the renamed file and not a new one that took the old name. */
export function runMoved(from: string, to: string) {
  const move = <T extends { path?: string }>(r: T): T =>
    r.path !== undefined && within(r.path, from) ? { ...r, path: movedPath(r.path, from, to) } : r;
  if (runWriter.lastRun.value) runWriter.lastRun.value = move(runWriter.lastRun.value);
  if (runWriter.runningHead.value) runWriter.runningHead.value = move(runWriter.runningHead.value);
  runWriter.log.value = runWriter.log.value.map((i) =>
    i.t === "runhead" ? { ...i, run: move(i.run) } : i.t === "text" && i.end ? { ...i, end: move(i.end) } : i,
  );
}
export const log: ReadonlySignal<LogItem[]> = runWriter.log;
export const lastRun: ReadonlySignal<LastRun | null> = runWriter.lastRun;
export const runningHead: ReadonlySignal<RunHead | null> = runWriter.runningHead;
export const engineRuns: ReadonlySignal<number> = runWriter.engineRuns;
export const history: ReadonlySignal<string[]> = runWriter.history;
export const results: ReadonlySignal<Results | null> = runWriter.results;
export const macros: ReadonlySignal<Macros | null> = runWriter.macros;
export const data: ReadonlySignal<DataSummary | null> = runWriter.data;
export const rows: ReadonlySignal<BrowseRows | null> = runWriter.rows;
export const memory: ReadonlySignal<Memory | null> = runWriter.memory;
export const graphs: ReadonlySignal<Graph[]> = runWriter.graphs;
export const graphIndex = computed(() => {
  const list = graphs.value;
  const at = list.findIndex((g) => g.n === pickedGraph.value);
  return at >= 0 ? at : Math.max(list.length - 1, 0);
});
export function selectGraph(n: number | null) {
  pickedGraph.value = n;
}
export function selectGraphAt(place: number) {
  const list = graphs.value;
  if (list.length) selectGraph(list[Math.min(Math.max(place, 0), list.length - 1)].n);
}
export const graphFull: ReadonlySignal<boolean> = fullSizeOpen;
export function showFullSize() {
  fullSizeOpen.value = true;
}
export function closeFullSize() {
  fullSizeOpen.value = false;
}
