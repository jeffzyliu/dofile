import type { Graph } from "#app/types.ts";

import { selectGraph, runWriter as W } from "#app/state/run.ts";
import { resolvedTheme } from "#app/state/theme.ts";

let lastGraphNumber = 0;

export const MAX_GRAPHS = 20;

export const nextGraphNumber = () => ++lastGraphNumber;

export function clearGraphs() {
  W.graphs.value = [];
  selectGraph(null); // the numbers start again, so a picked one would meet another graph
  lastGraphNumber = 0;
}

export function keepGraphs(added: Graph[]) {
  W.graphs.value = [...W.graphs.value, ...added].slice(-MAX_GRAPHS);
  selectGraph(null);
}

export function addFileGraph(path: string, png: string): Graph {
  const i = W.graphs.value.findIndex((g) => g.from === "file" && g.path === path);
  if (i >= 0) {
    const g: Graph = { ...W.graphs.value[i], png, theme: resolvedTheme.value };
    W.graphs.value = W.graphs.value.map((x, j) => (j === i ? g : x));
    selectGraph(g.n);
    return g;
  }
  const g: Graph = { n: nextGraphNumber(), png, theme: resolvedTheme.value, from: "file", path };
  keepGraphs([g]);
  return g;
}
