// The e2e hook's `state` object, and the tests' `S`: everything the state modules export, the controllers' own
// signals and the open tabs, as one object (test/hook-state.test.ts: no signal that takes an assignment is missing).

import * as Clock from "#app/state/clock.ts";
import * as Engine from "#app/state/engine.ts";
import * as Files from "#app/state/files.ts";
import * as FocusTargets from "#app/state/focus-targets.ts";
import * as Layout from "#app/state/layout.ts";
import * as Notices from "#app/state/notices.ts";
import * as Output from "#app/state/output.ts";
import * as Run from "#app/state/run.ts";
import * as Saved from "#app/state/saved.ts";
import * as Theme from "#app/state/theme.ts";

import { activeTab, tabs } from "#app/controllers/documents.ts";
import { editorAsked } from "#app/controllers/editor-commands.ts";
import { filesOpen } from "#app/controllers/file-fold.ts";
import { renaming } from "#app/controllers/file-rename.ts";
import { currentDir, folded, rovingPath } from "#app/controllers/file-tree.ts";
import { findAt, findOpen, findText } from "#app/controllers/log-find.ts";

export const hookState = () => ({
  ...Clock,
  ...Engine,
  ...Files,
  ...FocusTargets,
  ...Run,
  ...Layout,
  ...Notices,
  ...Output,
  ...Saved,
  ...Theme,
  tabs,
  activeTab,
  editorAsked,
  filesOpen,
  renaming,
  currentDir,
  folded,
  rovingPath,
  findAt,
  findOpen,
  findText,
});
