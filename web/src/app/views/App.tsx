// The editor page's layout (SPEC section 2). One tree for every width, so the editor and the log are never mounted
// twice; app.css arranges it by `data-layout` and the width.

import type { ComponentChildren } from "preact";

import type { OutputTab, PhoneTab } from "#app/types.ts";

import { takesReset } from "#app/lib/engine/predicates.ts";

import { engine } from "#app/state/engine.ts";
import { files, hasFiles } from "#app/state/files.ts";
import {
  isPhone,
  layout,
  outputTab,
  phoneTab,
  setSplit,
  showPhone,
  split,
  toggleWrap,
  wrap,
} from "#app/state/layout.ts";
import { cycleTheme, THEME_ARIA, THEME_LABEL, theme } from "#app/state/theme.ts";

import { activeTab, tabs } from "#app/controllers/documents.ts";
import { filesOpen, foldFiles, onFilesKey } from "#app/controllers/file-fold.ts";
import { downloadAll } from "#app/controllers/files.ts";

import { Icon } from "#app/ui/controls/Icon.tsx";
import { LiveRegion, ToastHost } from "#app/ui/controls/Live.tsx";
import type { MenuItem } from "#app/ui/controls/Menu.tsx";
import { MenuButton, MenuHost } from "#app/ui/controls/Menu.tsx";
import { Tablist, tabpanelProps } from "#app/ui/controls/Tablist.tsx";
import { useFocusTarget } from "#app/ui/focus/hooks.ts";

import { BannerSlot } from "#app/views/banners/index.tsx";
import { DialogHost } from "#app/views/dialogs/index.tsx";
import { askReset } from "#app/views/dialogs/ResetDialog.tsx";
import { DtaView } from "#app/views/dta/index.tsx";
import { Editor } from "#app/views/editor/Editor.tsx";
import { EditorTabs, FileSwitcher } from "#app/views/editor/EditorTabs.tsx";
import { FileBar } from "#app/views/editor/FileBar.tsx";
import { FilesBody, FilesHead, fileMenuItems, NewFileButton } from "#app/views/files/index.tsx";
import { FullSize } from "#app/views/full-size/index.tsx";
import { CommandLine } from "#app/views/log/CommandLine.tsx";
import { LogView } from "#app/views/log/LogView.tsx";
import { LogActions, logMenuItems } from "#app/views/log-actions/index.tsx";
import { DataTab, GraphTab, ResultsTab } from "#app/views/output/index.tsx";
import { PhoneStrip } from "#app/views/phone-strip/index.tsx";
import { StatusBar } from "#app/views/status-bar/index.tsx";
import { PhoneRun, RunControls } from "#app/views/toolbar/RunControls.tsx";

import { ABOUT, COMMANDS_URL, LANDING_URL } from "#app/env.ts";

/** Wrap lines leaves the menu open, so the visitor sees it flip. */
const wrapItem = (): MenuItem => ({ label: "Wrap lines", checked: wrap.value, onSelect: toggleWrap, keepOpen: true });

const moreItems = (): MenuItem[] => [
  {
    label: "Download all (.zip)",
    disabled: !hasFiles.value,
    onSelect: () => {
      downloadAll();
    },
  },
  wrapItem(), // no "Clear log": the Log head has it (on a phone, the strip's "Log ⋯")
  { label: "Reset the engine…", danger: true, disabled: !takesReset(engine.value), onSelect: askReset },
  "rule",
  { label: "Commands", href: COMMANDS_URL },
  { label: "About dofile", hint: ABOUT.dofile, href: LANDING_URL },
];

/** The phone hides the Files and Log heads: their actions are the phone strip's "Files ⋯" and "Log ⋯" buttons. */
const phoneMoreItems = (): MenuItem[] => [
  {
    label: (
      <span>
        Theme: <Icon name="theme" /> {THEME_LABEL[theme.value]}
      </span>
    ),
    onSelect: cycleTheme,
    keepOpen: true,
  },
  wrapItem(),
  { label: "Reset the engine…", danger: true, disabled: !takesReset(engine.value), onSelect: askReset },
  "rule",
  { label: "Commands", href: COMMANDS_URL },
  { label: "About dofile", hint: ABOUT.dofile, href: LANDING_URL },
];

/** The "More actions" button of the desktop toolbar and the phone's top bar: the registry's `more-actions` target. */
function MoreActions({ items }: { items: () => MenuItem[] }) {
  const button = useFocusTarget<HTMLButtonElement>("more-actions");
  return (
    <MenuButton label="More actions" items={items} ref={button}>
      <Icon name="more" />
    </MenuButton>
  );
}

const Toolbar = () => (
  <header class="toolbar">
    <h1 class="visually-hidden">dofile editor</h1>
    <a class="wordmark" href={LANDING_URL}>
      do<span>file</span>
    </a>
    <RunControls />
    <span class="spacer" />
    <button type="button" class="theme" aria-label={THEME_ARIA[theme.value]} onClick={cycleTheme}>
      <Icon name="theme" />
      <span class="theme-word">{THEME_LABEL[theme.value]}</span>
    </button>
    <MoreActions items={moreItems} />
  </header>
);

const VIEW_TITLE = { files: "Files", log: "Log", data: "Data", results: "Results" } as const;

const PhoneTopBar = () => (
  <header class="toolbar topbar">
    <h1 class="title">{phoneTab.value === "editor" ? <FileSwitcher /> : VIEW_TITLE[phoneTab.value]}</h1>
    <MoreActions items={phoneMoreItems} />
    <PhoneRun />
  </header>
);

interface PaneProps {
  view: PhoneTab;
  class: string;
  label: string;
  children: ComponentChildren;
  id?: string;
  tabIndex?: number;
  onKeyDown?: (e: KeyboardEvent) => void;
}

/** On a phone a pane is also one of the Views tablist's panels, hidden while another view is selected. */
function Pane({ view, class: cls, label, children, ...rest }: PaneProps) {
  const phone = isPhone.value;
  const panel = phone ? tabpanelProps("views", view) : {};
  const hidden = phone && phoneTab.value !== view;
  return (
    <section class={`pane ${cls}`} aria-label={label} {...rest} {...panel} hidden={hidden}>
      {children}
    </section>
  );
}

/** The Files button of the folded list: the registry's `files-toggle` target. */
function FilesToggle() {
  const button = useFocusTarget<HTMLButtonElement>("files-toggle");
  const n = files.value.filter((f) => !f.dir).length;
  return (
    <button
      type="button"
      class="fold-toggle"
      ref={button}
      aria-expanded={filesOpen.value}
      aria-controls="files-pane"
      onClick={() => foldFiles(!filesOpen.value)}
    >
      <Icon name="file" />
      Files{n > 0 && <span class="count">{n}</span>}
    </button>
  );
}

const OUTPUT_TABS = [
  { id: "graph", label: "Graph" },
  { id: "data", label: "Data" },
  { id: "results", label: "Results" },
] as const;
const UNSPLIT_TABS = [{ id: "log", label: "Log" }, ...OUTPUT_TABS] as const;

const OutputPanel = ({ tab }: { tab: Exclude<OutputTab, "log"> }) =>
  tab === "graph" ? <GraphTab /> : tab === "data" ? <DataTab /> : <ResultsTab />;

/** The log and the command line. Unsplit on a desktop, it is the one Output pane, with the tabs Log, Graph, Data and
 *  Results. On a phone app.css hides its head. */
function LogPane() {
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
        <LogActions />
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
      <BannerSlot place="log" />
      <div
        class="pane-body log-body"
        hidden={unsplit && tab !== "log"}
        {...(unsplit ? tabpanelProps("out", "log") : {})}
      >
        <LogView />
      </div>
      {unsplit && tab !== "log" && (
        <div class="pane-body" {...tabpanelProps("out", tab)}>
          <OutputPanel tab={tab} />
        </div>
      )}
      <CommandLine />
    </Pane>
  );
}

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
      <div class="pane-body">{phoneTab.value === "data" && <DataTab />}</div>
    </Pane>
    <Pane view="results" class="out-pane" label="Results">
      <BannerSlot place="output" />
      <div class="pane-body">{phoneTab.value === "results" && <ResultsTab />}</div>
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
      value={phoneTab.value}
      onChange={showPhone}
    />
  </nav>
);

export function App() {
  const phone = isPhone.value;
  // a .dta tab shows DtaView in the Editor's place; the Editor stays mounted, hidden
  const dta = tabs.value.find((t) => t.path === activeTab.value)?.kind === "dta" ? activeTab.value : null;
  return (
    <div class="app" data-layout={layout.value}>
      {phone ? <PhoneTopBar /> : <Toolbar />}
      {phone && (
        <PhoneStrip>
          {phoneTab.value === "files" && (
            <>
              <NewFileButton class="head-link icon strip-actions strip-new" />
              <MenuButton label="File actions" class="head-link strip-actions" items={fileMenuItems}>
                <span class="strip-word">Files</span>
                <Icon name="more" />
              </MenuButton>
            </>
          )}
          {phoneTab.value === "log" && (
            <MenuButton label="Log actions" class="head-link strip-actions" items={logMenuItems}>
              <span class="strip-word">Log</span>
              <Icon name="more" />
            </MenuButton>
          )}
        </PhoneStrip>
      )}
      {/* no data-files on a phone: there the file list is a view, never folded */}
      <main
        class="main"
        data-files={phone ? undefined : filesOpen.value ? "open" : "folded"}
        data-split={split.value ? "split" : "unsplit"}
      >
        <Pane view="files" class="files-pane" label="Files" id="files-pane" tabIndex={-1} onKeyDown={onFilesKey}>
          <div class="pane-head">
            <span class="pane-title">Files</span>
            <span class="spacer" />
            <FilesHead />
          </div>
          <BannerSlot place="files" />
          <div class="pane-body">
            <FilesBody />
          </div>
        </Pane>
        <Pane view="editor" class="editor-pane" label="Editor">
          <div class="pane-head">
            <FilesToggle />
            <EditorTabs />
            <span class="spacer" />
          </div>
          <BannerSlot place="editor" />
          <div class="pane-body">
            <FileBar />
            <div class="editor-slot" hidden={dta !== null}>
              <Editor />
            </div>
            {dta !== null && <DtaView path={dta} />}
          </div>
        </Pane>
        <div class="out">
          <LogPane />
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
