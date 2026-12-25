// One tab of the Output pane (docs/design/SPEC.md, section 3.7).
import type { OutputTab } from "#app/types.ts";

import { DataTab } from "./DataTab.tsx";
import { GraphTab } from "./GraphTab.tsx";
import { ResultsTab } from "./ResultsTab.tsx";

export const OutputPanel = ({ tab }: { tab: Exclude<OutputTab, "log"> }) =>
  tab === "graph" ? <GraphTab /> : tab === "data" ? <DataTab /> : <ResultsTab />;
