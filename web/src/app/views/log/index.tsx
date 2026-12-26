// The Log pane (docs/design/SPEC.md, section 3.5).
import type { ComponentChildren } from "preact";

import type { OutputTab } from "#app/types.ts";

import { OUTPUT_TABS } from "#app/lib/output/tabs.ts";

import { isPhone, outputTab, setSplit, split } from "#app/state/layout.ts";

import { Icon } from "#app/ui/controls/Icon.tsx";
import { Pane } from "#app/ui/controls/Pane.tsx";
import { Tablist, tabpanelProps } from "#app/ui/controls/Tablist.tsx";

import { CommandLine } from "./CommandLine.tsx";
import { LogView } from "./LogView.tsx";

const UNSPLIT_TABS = [{ id: "log", label: "Log" }, ...OUTPUT_TABS] as const;

interface LogPaneProps {
  actions: ComponentChildren;
  banners: ComponentChildren;
  // draws an Output tab, for the unsplit pane
  output: (tab: Exclude<OutputTab, "log">) => ComponentChildren;
}

/** The log and the command line. Unsplit on a desktop, it is the one Output pane, with the tabs Log, Graph, Data and
 *  Results. On a phone app.css hides its head. */
export function LogPane({ actions, banners, output }: LogPaneProps) {
  const unsplit = !isPhone.value && !split.value;
  const tab = outputTab.value;
  return (
    <Pane view="log" class="log-pane" label={unsplit ? "Output" : "Log"}>
      <div class={unsplit ? "pane-head tabbed" : "pane-head"}>
        {unsplit ? (
          <Tablist
            label="Output"
            idPrefix="out"
            tabs={[...UNSPLIT_TABS]}
            value={tab}
            onChange={(t) => {
              outputTab.value = t;
            }}
          />
        ) : (
          <span class="pane-title">Log</span>
        )}
        <span class="spacer" />
        {actions}
        <button
          type="button"
          class="head-link split-toggle"
          aria-label={split.value ? "Unsplit" : "Split"}
          title={split.value ? "Unsplit" : "Split"}
          onClick={() => setSplit(!split.value)}
        >
          <Icon name={split.value ? "unsplit" : "split"} />
          <span class="split-word">{split.value ? "Unsplit" : "Split"}</span>
        </button>
      </div>
      {banners}
      <div
        class="pane-body log-body"
        hidden={unsplit && tab !== "log"}
        {...(unsplit ? tabpanelProps("out", "log") : {})}
      >
        <LogView />
      </div>
      {unsplit && tab !== "log" && (
        <div class="pane-body" {...tabpanelProps("out", tab)}>
          {output(tab)}
        </div>
      )}
      <CommandLine />
    </Pane>
  );
}
