import { ask, fromAnywhere, fromNothing, shownElement } from "#app/state/focus-targets.ts";

import { activeTab } from "./documents.ts";
import { focusTree, treeShown } from "./file-tree.ts";

export function focusAfterClose() {
  if (activeTab.value !== null && shownElement("open-file-tab")) {
    ask("open-file-tab", { from: (at) => fromNothing(at) || !!at?.closest(".file-tabs") });
  } else if (treeShown()) {
    focusTree();
  } else {
    ask("editor", { from: fromAnywhere });
  }
}
