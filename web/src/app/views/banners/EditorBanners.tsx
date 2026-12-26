import type { BannerOf } from "#app/types.ts";

import { saveAs } from "#app/lib/files/save-as.ts";
import { baseName } from "#app/lib/files/tree.ts";

import { dismiss } from "#app/state/notices.ts";

import { savedIsText, textOf } from "#app/controllers/documents.ts";
import { reloadFromStore } from "#app/controllers/files.ts";

import { DismissibleBanner } from "#app/ui/controls/DismissibleBanner.tsx";

const CHANGED_BY = {
  run: { who: "The run", theirFile: "the file the run wrote", button: "Reload from the run" },
  "other-tab": { who: "Another tab", theirFile: "the file the other tab saved", button: "Reload the saved file" },
  upload: { who: "The upload", theirFile: "the uploaded file", button: "Reload the uploaded file" },
  sample: { who: "Restoring the sample", theirFile: "the sample's file", button: "Reload the sample's file" },
  rename: { who: "The rename", theirFile: "the renamed file", button: "Reload the renamed file" },
};

export const RunChangedBanner = ({ banner }: { banner: BannerOf<"run-changed"> }) => {
  const name = baseName(banner.path);
  const text = savedIsText(banner.path);
  const { who, theirFile, button } = CHANGED_BY[banner.by ?? "run"];

  const reload = async () => {
    if (await reloadFromStore(banner.path, banner.by)) dismiss(banner);
  };

  return (
    <DismissibleBanner
      // its Reload goes when the file is no longer text: a new banner hands the focus on
      key={String(text)}
      banner={banner}
      kind="warn"
      actions={
        text && (
          <button type="button" class="btn" onClick={reload}>
            {button}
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
