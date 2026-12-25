// The banners above the editor. A save that failed: one per file, removed by a later save that works or by a reload.
// Download is the editor's text, saved or not, in the file's line break. Both banners hand the focus on when they go
// with the focus in them (DismissibleBanner).

import type { BannerOf } from "#app/types.ts";

import { saveAs } from "#app/lib/files/save-as.ts";
import { baseName } from "#app/lib/files/tree.ts";

import { dismiss } from "#app/state/notices.ts";

import { savedIsText, textOf } from "#app/controllers/documents.ts";
import { reloadFromStore } from "#app/controllers/files.ts";

import { DismissibleBanner } from "#app/ui/DismissibleBanner.tsx";

export const SaveFailedBanner = ({ banner }: { banner: BannerOf<"save-failed"> }) => {
  const name = baseName(banner.path);
  const download = () => {
    const text = textOf(banner.path);
    if (text !== null) saveAs(new Blob([text], { type: "text/plain" }), name);
  };
  return (
    <DismissibleBanner
      banner={banner}
      kind="error"
      actions={
        <button type="button" class="btn" onClick={download}>
          Download
        </button>
      }
    >
      <b>{`${name} couldn't be saved:`}</b> {`${banner.message.replace(/\.$/, "")}.`}{" "}
      {"Your edits are still in the editor; download them to keep a copy."}
    </DismissibleBanner>
  );
};

// A run rewrote an open file that has unsaved edits, or wrote something that is not text over an open file. The editor
// keeps its text and the tab stays unsaved, so a Save then replaces the run's version knowingly. "Reload from the run"
// takes the store's version and drops the edits. A save, a reload, a close or a delete of the file removes the banner;
// a rename moves it (documents.ts). After a take-over the same goes for a file another browser tab saved.
export const RunChangedBanner = ({ banner }: { banner: BannerOf<"run-changed"> }) => {
  const name = baseName(banner.path);
  const text = savedIsText(banner.path);
  const otherTab = banner.by === "other-tab";
  const who = otherTab ? "Another tab" : "The run";
  const theirFile = otherTab ? "the file the other tab saved" : "the file the run wrote";
  const reload = async () => {
    await reloadFromStore(banner.path);
    dismiss(banner);
  };
  return (
    <DismissibleBanner
      banner={banner}
      kind="warn"
      actions={
        text && (
          <button type="button" class="btn" onClick={reload}>
            {otherTab ? "Reload the saved file" : "Reload from the run"}
          </button>
        )
      }
    >
      {text ? (
        <>
          <b>{`${who} changed ${name}.`}</b>{" "}
          {`Your unsaved edits are still in the editor; saving them overwrites ${theirFile}.`}
        </>
      ) : (
        <>
          <b>{`${who} changed ${name}, and it is no longer text.`}</b>{" "}
          {`The editor still shows your text; saving it overwrites ${theirFile}.`}
        </>
      )}
    </DismissibleBanner>
  );
};
