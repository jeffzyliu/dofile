// The Graph tab (docs/design/SPEC.md, section 3.7): the shown graph on its card, and a foot with a thumbnail for each
// graph and the actions. `graphIndex` is always in range, so a "Clear log" or a drop of the oldest graph never leaves
// the tab on nothing.

import { graphTitle } from "#app/lib/output/format.ts";

import { graphIndex, graphs, showFullSize } from "#app/state/run.ts";

import { exportPng } from "#app/controllers/clip.ts";

import { GraphCard, Thumbs } from "#app/ui/controls/GraphCard.tsx";

const NO_GRAPHS = "Graphs drawn by a run appear here, for example ";
const FILE_HINT = ". A .png from the file list opens here too.";

const EmptyGraph = () => (
  <div class="empty">
    <b>No graphs yet</b>
    {NO_GRAPHS}
    <code>scatter wage educ</code>
    {FILE_HINT}
  </div>
);

export function GraphTab() {
  const list = graphs.value;
  if (!list.length) return <EmptyGraph />;

  const at = graphIndex.value;
  const g = list[at];
  return (
    <div class="graph-wrap">
      <GraphCard g={g} list={list} />
      <div class="graph-foot">
        <Thumbs list={list} current={at} label="Graphs" />
        <span class="foot-title">{graphTitle(g, list)}</span>
        <span class="spacer" />
        <button
          type="button"
          class="head-link"
          onClick={(e) => {
            // Safari focuses no pressed button: the view hands the focus back to the active element
            e.currentTarget.focus();
            showFullSize();
          }}
        >
          Open full size
        </button>
        <button type="button" class="head-link" onClick={() => void exportPng(g)}>
          Export PNG
        </button>
      </div>
    </div>
  );
}
