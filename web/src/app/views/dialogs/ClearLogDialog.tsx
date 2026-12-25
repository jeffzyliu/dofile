// The Clear log dialog (docs/design/SPEC.md, sections 3.5 and 3.10). It may be open during a run: clearLog() keeps the
// streaming run's text item.

import type { DialogOf } from "#app/types.ts";

import { closeDialog } from "#app/state/notices.ts";

import { clearLog } from "#app/controllers/run.ts";

import { Dialog } from "#app/ui/controls/Dialog.tsx";

const close = () => {
  closeDialog();
};

export function ClearLogDialog(_: { dialog: DialogOf<"clear-log"> }) {
  return (
    <Dialog
      role="alertdialog"
      title="Clear the log?"
      onCancel={close}
      actions={
        <>
          <button type="button" class="btn" data-autofocus onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            class="btn stop live"
            onClick={() => {
              close();
              clearLog();
            }}
          >
            Clear log
          </button>
        </>
      }
    >
      <p>This removes the log and the graphs. Your data and your files stay.</p>
    </Dialog>
  );
}
