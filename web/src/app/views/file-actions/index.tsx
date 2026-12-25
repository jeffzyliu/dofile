// The files' actions, "+" and the menu "File actions" (docs/design/SPEC.md, section 3.1): in the Files pane's head, and on
// a phone, which hides that head, in the strip while the Files view is shown.

import { files, hasFiles } from "#app/state/files.ts";
import { openDialog } from "#app/state/notices.ts";

import { pickUpload } from "#app/controllers/file-picker.ts";
import { startDraft } from "#app/controllers/file-rename.ts";
import { newFileDir } from "#app/controllers/file-tree.ts";
import { downloadAll } from "#app/controllers/files.ts";
import { restoreSample } from "#app/controllers/sample.ts";

import { Icon } from "#app/ui/controls/Icon.tsx";
import type { MenuItem } from "#app/ui/controls/Menu.tsx";
import { MenuButton } from "#app/ui/controls/Menu.tsx";
import { useFocusTarget } from "#app/ui/focus/hooks.ts";

/** The menu "File actions". */
const fileMenuItems = (): MenuItem[] => [
  { label: "New .do file", onSelect: () => startDraft("file", newFileDir()) },
  { label: "New folder", onSelect: () => startDraft("folder", newFileDir()) },
  { label: "Upload files", onSelect: () => pickUpload("files") },
  { label: "Upload a folder", onSelect: () => pickUpload("folder") },
  {
    label: "Download all (.zip)",
    disabled: !hasFiles.value,
    onSelect: () => {
      void downloadAll();
    },
  },
  "rule",
  {
    label: "Restore the sample",
    onSelect: () => {
      void restoreSample();
    },
  },
  {
    label: "Delete all files…",
    danger: true,
    disabled: !hasFiles.value,
    onSelect: () => {
      openDialog({ d: "delete-all", count: files.value.filter((f) => !f.dir).length });
    },
  },
];

/** The "+": a new file in the current folder (newFileDir). */
function NewFileButton({ class: cls }: { class: string }) {
  const dir = newFileDir();
  const label = dir ? `New file in ${dir}/` : "New file";
  return (
    <button type="button" class={cls} aria-label={label} onClick={() => startDraft("file", dir)}>
      <Icon name="plus" />
    </button>
  );
}

function HeadActions() {
  // with no rows a request for the row in the tab order comes here, File actions
  const button = useFocusTarget<HTMLButtonElement>("tree", { get: (own) => (files.value.length ? null : own) });
  return (
    <>
      <NewFileButton class="head-link icon" />
      <MenuButton ref={button} label="File actions" class="head-link icon" items={fileMenuItems}>
        <Icon name="more" />
      </MenuButton>
    </>
  );
}

const StripActions = () => (
  <>
    <NewFileButton class="head-link icon strip-actions strip-new" />
    <MenuButton label="File actions" class="head-link strip-actions" items={fileMenuItems}>
      <span class="strip-word">Files</span>
      <Icon name="more" />
    </MenuButton>
  </>
);

export const FileActions = ({ place }: { place: "head" | "strip" }) =>
  place === "head" ? <HeadActions /> : <StripActions />;
