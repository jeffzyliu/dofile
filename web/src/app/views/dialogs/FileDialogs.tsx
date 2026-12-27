import { useLayoutEffect, useRef, useState } from "preact/hooks";

import type { DialogOf } from "#app/types.ts";

import { formatSize } from "#app/lib/files/bytes.ts";
import { baseName, shortDate } from "#app/lib/files/tree.ts";

import { files } from "#app/state/files.ts";
import { closeDialog } from "#app/state/notices.ts";

import { focusAfterClose } from "#app/controllers/close-focus.ts";
import { close as closeTab, save as saveTab, tabs } from "#app/controllers/documents.ts";
import { deleteAll, deleteEntries, deleteFailed } from "#app/controllers/file-ops.ts";
import { focusRow, focusTree, rowBeside } from "#app/controllers/file-tree.ts";
import type { ClashAnswer } from "#app/controllers/file-upload.ts";
import { answerClash, clashNow, WORDS } from "#app/controllers/file-upload.ts";
import { refresh } from "#app/controllers/files.ts";

import { Dialog } from "#app/ui/controls/Dialog.tsx";

const close = () => {
  closeDialog();
};

/**
 * Cancels when the view goes without an answer. A layout effect, so a view replaced before its first paint cancels too.
 */
function useAnswer(cancel: () => void) {
  const done = useRef(false);
  const later = useRef(cancel);
  later.current = cancel;

  useLayoutEffect(
    () => () => {
      if (!done.current) later.current();
    },
    [],
  );

  return () => {
    done.current = true;
  };
}

const hasEdits = (path: string) => tabs.value.some((t) => t.path === path && t.dirty);

export function ClashDialog({ dialog: d }: { dialog: DialogOf<"clash"> }) {
  const facts = clashNow();
  const [isForRest, setForRest] = useState(false);
  const answered = useAnswer(() => answerClash("stop"));

  const give = (a: ClashAnswer) => {
    answered();
    close();
    answerClash(a);
  };

  const remainingCount = facts?.remainingCount ?? d.total - d.index;
  const unaskedCount = facts?.unaskedCount ?? 0;
  const words = facts?.words ?? WORDS.upload;
  return (
    <Dialog
      role="alertdialog"
      title={words[facts?.changedWhileAsked ? "changedTitle" : facts && !facts.yours ? "openTitle" : "title"](d.path)}
      describedBy="clash-question"
      onCancel={() => give("stop")}
      actions={
        <>
          <button type="button" class="btn" onClick={() => give({ replace: true, isForRest })}>
            {words.replace}
          </button>
          <button type="button" class="btn primary" data-autofocus onClick={() => give({ replace: false, isForRest })}>
            Keep mine
          </button>
        </>
      }
    >
      <p id="clash-question">{facts?.changedWhileAsked ? words.changedQuestion : words.question}</p>
      {facts?.hasUnsavedEdits && <p>{baseName(d.path)} is open with unsaved edits; replacing it discards them.</p>}
      <p class="meta">
        {facts?.yours && `Yours: ${formatSize(facts.yours.size)}, ${shortDate(facts.yours.mtime)} · `}
        {facts && `${words.theirs}: ${formatSize(facts.uploadedBytes)} · `}
        {`clash ${d.index} of ${d.total}`}
        {unaskedCount > 0 && ` · ${words.others(unaskedCount)}`}.
      </p>
      {remainingCount > 0 && (
        <label class="check">
          <input type="checkbox" checked={isForRest} onChange={(e) => setForRest(e.currentTarget.checked)} />
          Do the same for the other {remainingCount === 1 ? "clash" : `${remainingCount} clashes`}
        </label>
      )}
    </Dialog>
  );
}

export function DeleteDialog({ dialog: d }: { dialog: DialogOf<"delete"> }) {
  const dirs = new Set(files.value.filter((f) => f.dir).map((f) => f.path));
  const names = d.paths.map((p) => (dirs.has(p) ? `${p}/` : p));
  const hasFolder = d.paths.some((p) => dirs.has(p));

  const remove = () => {
    const beside = rowBeside(d.paths[0]);
    const focusBeside = () => {
      if (beside !== null && files.value.some((f) => f.path === beside)) {
        focusRow(beside);
      } else {
        focusTree();
      }
    };

    close();
    // the focused row goes with the file, so the tree takes the focus once the list has been read again
    deleteEntries(d.paths)
      .then(refresh)
      .then(focusBeside, deleteFailed(names.join(", ")));
  };

  return (
    <Dialog
      role="alertdialog"
      title={`Delete ${names.join(", ")}?`}
      onCancel={close}
      actions={
        <>
          <button type="button" class="btn" data-autofocus onClick={close}>
            Cancel
          </button>
          <button type="button" class="btn stop live" onClick={remove}>
            Delete
          </button>
        </>
      }
    >
      <p>
        {hasFolder
          ? "The folder and its files exist only in this browser. This can't be undone."
          : "It exists only in this browser. This can't be undone."}
      </p>
    </Dialog>
  );
}

export function DeleteAllDialog({ dialog: d }: { dialog: DialogOf<"delete-all"> }) {
  const remove = () => {
    close();
    deleteAll().catch(deleteFailed("all the files"));
  };

  return (
    <Dialog
      role="alertdialog"
      title={`Delete all ${d.count} ${d.count === 1 ? "file" : "files"}?`}
      onCancel={close}
      actions={
        <>
          <button type="button" class="btn" data-autofocus onClick={close}>
            Cancel
          </button>
          <button type="button" class="btn stop live" onClick={remove}>
            Delete all
          </button>
        </>
      }
    >
      <p>This removes every file dofile keeps in this browser. This can't be undone.</p>
    </Dialog>
  );
}

export function CloseTabDialog({ dialog: d }: { dialog: DialogOf<"close-tab"> }) {
  const saving = useRef(false);

  // the dialog stays open while the file is written, so the focus moves only once
  const save = async () => {
    if (saving.current) return;
    saving.current = true;
    const saved = await saveTab(d.path);

    const isStillAsked = closeDialog(d);
    if (!isStillAsked || !saved || hasEdits(d.path)) return;
    closeTab(d.path);
    focusAfterClose();
  };

  const discard = () => {
    close();
    closeTab(d.path);
    focusAfterClose();
  };

  return (
    <Dialog
      title={`Save changes to ${baseName(d.path)}?`}
      onCancel={close}
      actions={
        <>
          <button type="button" class="btn" onClick={close}>
            Cancel
          </button>
          <button type="button" class="btn" onClick={discard}>
            Don't save
          </button>
          <button type="button" class="btn primary" data-autofocus onClick={save}>
            Save
          </button>
        </>
      }
    />
  );
}
