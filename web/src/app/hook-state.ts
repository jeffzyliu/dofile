// The e2e hook's `state` object, and the tests' `S`: the signals and owner functions of every state module, the theme, the
// Data tab's pick and the open tabs, as one object.

import * as Engine from "#app/state/engine.ts";
import * as Files from "#app/state/files.ts";
import * as Layout from "#app/state/layout.ts";
import * as Notices from "#app/state/notices.ts";
import { pickedVar, pickVar } from "#app/state/output.ts";
import * as Run from "#app/state/run.ts";
import * as Saved from "#app/state/saved.ts";
import { resolvedTheme, setTheme, theme } from "#app/state/theme.ts";

import { activeTab, tabs } from "#app/editor/documents.ts";

export const hookState = () => ({
  ...Engine,
  ...Files,
  ...Run,
  ...Layout,
  ...Notices,
  ...Saved,
  theme,
  resolvedTheme,
  setTheme,
  pickedVar,
  pickVar,
  tabs,
  activeTab,
});
