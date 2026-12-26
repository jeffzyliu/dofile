// The editor page's layout (SPEC section 2). One tree for every width, so the editor and the log are never mounted
// twice; app.css arranges it by `data-layout` and the width. It places the views and hands one to another where a pane
// holds a part of another view's: no view imports its neighbor.
import { OUTPUT_TABS } from "#app/lib/output/tabs.ts";

import { isPhone, layout, outputTab, phoneView, showPhone, split } from "#app/state/layout.ts";

import { activeTab, tabs } from "#app/controllers/documents.ts";
import { filesOpen } from "#app/controllers/file-fold.ts";

import { LiveRegion, ToastHost } from "#app/ui/controls/Live.tsx";
import { MenuHost } from "#app/ui/controls/Menu.tsx";
import { Pane } from "#app/ui/controls/Pane.tsx";
import { Tablist, tabpanelProps } from "#app/ui/controls/Tablist.tsx";

import { BannerSlot } from "#views/banners";
import { DialogHost } from "#views/dialogs";
import { DtaView } from "#views/dta";
import { EditorPane } from "#views/editor";
import { FileActions } from "#views/file-actions";
import { FilesPane } from "#views/files";
import { FullSize } from "#views/full-size";
import { LogPane } from "#views/log";
import { LogActions } from "#views/log-actions";
import { OutputPanel } from "#views/output";
import { PhoneStrip } from "#views/phone-strip";
import { StatusBar } from "#views/status-bar";
import { Toolbar } from "#views/toolbar";

function OutputPane() {
  if (!split.value) return null;

  const tab = outputTab.value === "log" ? "graph" : outputTab.value;
  return (
    <section class="pane out-pane" aria-label="Graph, data and results">
      <div class="pane-head">
        <Tablist
          label="Output"
          idPrefix="out"
          tabs={[...OUTPUT_TABS]}
          value={tab}
          onChange={(t) => {
            outputTab.value = t;
          }}
        />
      </div>
      <div class="pane-body" {...tabpanelProps("out", tab)}>
        <OutputPanel tab={tab} />
      </div>
    </section>
  );
}

/** No Graph view on a phone: graphs show in its log. These banner slots hold only the banners shown on every phone
 *  view. */
const PhoneOutputViews = () => (
  <>
    <Pane view="data" class="out-pane" label="Data">
      <BannerSlot place="output" />
      <div class="pane-body">{phoneView.value === "data" && <OutputPanel tab="data" />}</div>
    </Pane>
    <Pane view="results" class="out-pane" label="Results">
      <BannerSlot place="output" />
      <div class="pane-body">{phoneView.value === "results" && <OutputPanel tab="results" />}</div>
    </Pane>
  </>
);

const VIEWS = (["files", "editor", "log", "data", "results"] as const).map((id) => ({
  id,
  label: id[0].toUpperCase() + id.slice(1),
  marker: <i aria-hidden="true" />,
}));

const PhoneViews = () => (
  <nav class="views" aria-label="Views">
    <Tablist
      label="Views"
      idPrefix="views"
      class="tabbar"
      tabClass="view"
      tabs={VIEWS}
      value={phoneView.value}
      onChange={showPhone}
    />
  </nav>
);

export function App() {
  const phone = isPhone.value;
  const dta = tabs.value.find((t) => t.path === activeTab.value)?.kind === "dta" ? activeTab.value : null;
  return (
    <div class="app" data-layout={layout.value}>
      <Toolbar />
      {phone && (
        <PhoneStrip>
          {phoneView.value === "files" && <FileActions place="strip" />}
          {phoneView.value === "log" && <LogActions place="strip" />}
        </PhoneStrip>
      )}
      {/* no data-files on a phone: there the file list is a view, never folded */}
      <main
        class="main"
        data-files={phone ? undefined : filesOpen.value ? "open" : "folded"}
        data-split={split.value ? "split" : "unsplit"}
      >
        <FilesPane actions={<FileActions place="head" />} banners={<BannerSlot place="files" />} />
        <EditorPane banners={<BannerSlot place="editor" />} instead={dta !== null ? <DtaView path={dta} /> : null} />
        <div class="out">
          <LogPane
            actions={<LogActions place="head" />}
            banners={<BannerSlot place="log" />}
            output={(tab) => <OutputPanel tab={tab} />}
          />
          {phone ? <PhoneOutputViews /> : <OutputPane />}
        </div>
      </main>
      {phone ? <PhoneViews /> : <StatusBar />}
      <FullSize />
      <LiveRegion />
      <ToastHost />
      <MenuHost />
      <DialogHost />
    </div>
  );
}
