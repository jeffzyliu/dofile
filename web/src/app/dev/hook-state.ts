// The e2e hook's `state` object, and the tests' `S`: the signals and owner functions of the state modules and the open
// tabs, as one object. Not yet in it: state/clock.ts, state/focus-targets.ts, and state/output.ts but for the Data tab's
// pick.

import * as Engine from "#app/state/engine.ts";
import * as Files from "#app/state/files.ts";
import * as Layout from "#app/state/layout.ts";
import * as Notices from "#app/state/notices.ts";
import { pickedVar, pickVar } from "#app/state/output.ts";
import * as Run from "#app/state/run.ts";
import * as Saved from "#app/state/saved.ts";
import { resolvedTheme, setTheme, theme } from "#app/state/theme.ts";

import { activeTab, tabs } from "#app/controllers/documents.ts";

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
