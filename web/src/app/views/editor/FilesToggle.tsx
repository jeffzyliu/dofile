import { files } from "#app/state/files.ts";

import { filesOpen, foldFiles } from "#app/controllers/file-fold.ts";

import { Icon } from "#app/ui/controls/Icon.tsx";
import { useFocusTarget } from "#app/ui/focus/hooks.ts";

/** The Files button of the folded list: the registry's `files-toggle` target. */
export function FilesToggle() {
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
