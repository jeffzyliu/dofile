// A graph on its card, and the thumbnails that choose one: drawn by the Graph tab and the full-size view.
import type { ComponentChildren } from "preact";

import type { Graph } from "#app/types.ts";

import { cardTheme } from "#app/lib/output/card-theme.ts";
import { graphAlt, graphSubject } from "#app/lib/output/format.ts";

import { selectGraph } from "#app/state/run.ts";

/** The data URL of a graph's PNG. */
const src = (g: Graph) => `data:image/png;base64,${g.png}`;

/** A thumbnail for each graph: a button that shows that graph (the tab's foot, and the full-size view's strip). */
export function Thumbs({ list, current, label }: { list: Graph[]; current: number; label: string }) {
  return (
    <fieldset class="thumbs" aria-label={label}>
      {list.map((g, i) => (
        <button
          type="button"
          key={g.n}
          class={`thumb${i === current ? " on" : ""}`}
          style={{ backgroundImage: `url(${src(g)})` }}
          aria-label={`Show graph ${g.n}${graphSubject(g) ? `: ${graphSubject(g)}` : ""}`}
          aria-current={i === current ? "true" : undefined}
          onClick={() => {
            selectGraph(g.n);
          }}
        />
      ))}
    </fieldset>
  );
}

export const GraphCard = ({ g, list, children }: { g: Graph; list: Graph[]; children?: ComponentChildren }) => (
  <div class="graph-card" data-theme={cardTheme(g)}>
    <img src={src(g)} alt={graphAlt(g, list)} />
    {children}
  </div>
);
