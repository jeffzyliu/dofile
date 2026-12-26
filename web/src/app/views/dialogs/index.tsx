// Keyed on the whole value: clash 2 after clash 1 is a new dialog, and its focus starts again.
import type { ComponentType } from "preact";

import type { DialogName, DialogOf } from "#app/types.ts";

import { dialog } from "#app/state/notices.ts";

import { ClearLogDialog } from "./ClearLogDialog.tsx";
import { DownloadDialog, OtherTabDialog } from "./DownloadDialog.tsx";
import { ClashDialog, CloseTabDialog, DeleteAllDialog, DeleteDialog } from "./FileDialogs.tsx";
import { ResetDialog } from "./ResetDialog.tsx";

const VIEWS: { [K in DialogName]: ComponentType<{ dialog: DialogOf<K> }> } = {
  download: DownloadDialog,
  "other-tab": OtherTabDialog,
  reset: ResetDialog,
  clash: ClashDialog,
  delete: DeleteDialog,
  "delete-all": DeleteAllDialog,
  "clear-log": ClearLogDialog,
  "close-tab": CloseTabDialog,
};

export function DialogHost() {
  const d = dialog.value;
  if (!d) return null;
  // TypeScript cannot tell that VIEWS[d.d] takes d's kind
  const View = VIEWS[d.d] as ComponentType<{ dialog: typeof d }>;
  return <View key={JSON.stringify(d)} dialog={d} />;
}
