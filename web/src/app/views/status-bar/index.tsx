// The status bar (docs/design/SPEC.md, sections 3.6 and 5): draws the parts of status.ts's full form. Not a live region:
// say() in state/notices.ts announces changes. "Not affiliated with StataCorp" shows from 1200 px only (app.css): under it the
// bar has no room for it beside the longest last run. Screen readers get the full sentence (AFFILIATION).

import type { StatusPart } from "#app/lib/engine/status.ts";

import { statusNow } from "#app/controllers/status-now.ts";

import { GraphsLoading } from "#app/ui/controls/GraphsLoading.tsx";

function BarPart({ p }: { p: StatusPart }) {
  switch (p.t) {
    case "state":
      return (
        <span data-state={p.state}>
          <span class={`pulse${p.busy ? " busy" : ""}`} aria-hidden="true" />
          {p.bold && <b>{p.bold}</b>}
          {p.rest}
        </span>
      );
    case "timer":
    case "note":
      return <span>{p.text}</span>;
    case "lastRun":
      return (
        <span class="last-run">
          {p.lead}
          {p.rc && <span class="rc-err">{p.rc}</span>}
          {p.tail}
        </span>
      );
    case "graphs":
      return <GraphsLoading g={p} />;
    case "memory":
      return <span title={p.title}>{p.text}</span>;
    case "spacer":
      return <span class="spacer" />;
    case "affiliation":
      return (
        <span class="affiliation">
          <span aria-hidden="true" title={p.full}>
            {p.short}
          </span>
          <span class="visually-hidden">{p.full}</span>
        </span>
      );
    case "jump":
      return null;
  }
}

export function StatusBar() {
  return (
    <footer class="statusbar">
      {statusNow("full").map((p) => (
        <BarPart key={p.t} p={p} />
      ))}
    </footer>
  );
}
