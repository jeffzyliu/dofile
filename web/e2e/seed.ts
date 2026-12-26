// What a test sets up in the page's state through the hook. The casts write signals that a view may only read.
import type { Page } from "@playwright/test";
import type { Signal } from "@preact/signals";

import type { DofileHook } from "./hook.ts";

type State = DofileHook["state"];
type Writable<K extends keyof State> = State[K] extends { value: infer T } ? Signal<T> : never;

type EngineState = State["engine"]["value"];
// any fields: a test may show a state with some left out
export type EngineSeed = { s: EngineState["s"] } & Record<string, unknown>;
export type Banner = Parameters<State["addBanner"]>[0];
export type Dialog = NonNullable<State["dialog"]["value"]>;
export type LogItems = State["runWriter"]["log"]["value"];
export type Graphs = State["runWriter"]["graphs"]["value"];
export type LastRun = State["runWriter"]["lastRun"]["value"];
export type PhoneView = State["phoneView"]["value"];
export type Tabs = State["tabs"]["value"];
export type Selection = DofileHook["selection"]["value"];

// the machine stays where it is
export const showEngine = (page: Page, engine: EngineSeed, dialog?: Dialog) =>
  page.evaluate(
    (v) => {
      (window.__dofile.state.engine as Writable<"engine">).value = v.engine as EngineState;
      if (v.dialog) window.__dofile.state.openDialog(v.dialog);
    },
    { engine, dialog },
  );

export const showPhoneView = (page: Page, phoneView: PhoneView, also: { toast?: string; engine?: EngineSeed } = {}) =>
  page.evaluate(
    (v) => {
      const S = window.__dofile.state;
      S.showPhone(v.phoneView);
      if (v.also.engine) (S.engine as Writable<"engine">).value = v.also.engine as EngineState;
      if (v.also.toast !== undefined) S.showToast(v.also.toast);
    },
    { phoneView, also },
  );

export const showTheme = (page: Page, theme: "light" | "dark") =>
  page.evaluate((t) => {
    window.__dofile.state.setTheme(t);
    document.documentElement.dataset.theme = t;
  }, theme);

export const showUnsplitOutput = (page: Page, outputTab: "graph" | "log") =>
  page.evaluate((t) => {
    window.__dofile.state.split.value = false;
    window.__dofile.state.outputTab.value = t;
  }, outputTab);

export const openDialog = (page: Page, dialog: Dialog) =>
  page.evaluate((d) => {
    window.__dofile.state.openDialog(d);
  }, dialog);

export const closeDialog = (page: Page) =>
  page.evaluate(() => {
    window.__dofile.state.closeDialog();
  });

export const clearToast = (page: Page) =>
  page.evaluate(() => {
    (window.__dofile.state.toast as Writable<"toast">).value = null;
  });

export const addBanner = (page: Page, banner: Banner) =>
  page.evaluate((b) => window.__dofile.state.addBanner(b), banner);

export const dismissBanner = (page: Page, banner: { b: Banner["b"]; path?: string }) =>
  page.evaluate((b) => window.__dofile.state.dismiss(b as Banner), banner);

export const seedLog = (page: Page, items: LogItems) =>
  page.evaluate((v) => {
    window.__dofile.state.runWriter.log.value = v;
  }, items);

export const seedGraphs = (page: Page, graphs: Graphs, { full = false } = {}) =>
  page.evaluate(
    (v) => {
      window.__dofile.state.runWriter.graphs.value = v.graphs;
      if (v.full) window.__dofile.state.showFullSize();
    },
    { graphs, full },
  );

export const seedRunOutput = (page: Page, { graphs, log }: { graphs: Graphs; log: LogItems }) =>
  page.evaluate(
    (v) => {
      window.__dofile.state.runWriter.graphs.value = v.graphs;
      window.__dofile.state.runWriter.log.value = v.log;
    },
    { graphs, log },
  );

export const seedLastRun = (page: Page, run: LastRun) =>
  page.evaluate((v) => {
    window.__dofile.state.runWriter.lastRun.value = v;
  }, run);

export const showGraphFull = (page: Page) =>
  page.evaluate(() => {
    window.__dofile.state.showFullSize();
  });

// a space at its end, without typing
export const markDirty = (page: Page, path: string) =>
  page.evaluate((p) => window.__dofile.documents.markDirty(p), path);

// a phone stays on its view, where opening a file would show the Editor
export const activateTab = (page: Page, path: string) =>
  page.evaluate((p) => window.__dofile.documents.activate(p), path);

export const showTabs = (page: Page, tabs: Tabs, active: string | null, phoneView?: PhoneView) =>
  page.evaluate(
    (v) => {
      window.__dofile.documents.showTabs(v.tabs, v.active);
      if (v.phoneView) window.__dofile.state.showPhone(v.phoneView);
    },
    { tabs, active, phoneView },
  );

// A text tab gets as many empty lines as the selection needs.
export const seedEditorBox = (
  page: Page,
  { engine, tabs, active, selection }: { engine: EngineSeed; tabs: Tabs; active: string | null; selection: Selection },
) =>
  page.evaluate(
    (v) => {
      const d = window.__dofile;
      d.state.closeDialog();
      (d.state.engine as Writable<"engine">).value = v.engine as EngineState;
      d.documents.showTabs(v.tabs, v.active, v.selection?.[1] ?? 1);
      d.documents.selectLines(v.selection);
    },
    { engine, tabs, active, selection },
  );

export const seedStatusBar = (
  page: Page,
  { persisted, memory, lastRun }: { persisted: boolean; memory: State["memory"]["value"]; lastRun: LastRun },
) =>
  page.evaluate(
    (v) => {
      const S = window.__dofile.state;
      (S.persisted as Writable<"persisted">).value = v.persisted;
      (S.memory as Writable<"memory">).value = v.memory;
      S.runWriter.lastRun.value = v.lastRun;
    },
    { persisted, memory, lastRun },
  );
