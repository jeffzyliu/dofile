// ui.css shows the three links or the one menu, by the head's width, so the tabs are never clipped.

import { saveAs } from "#app/lib/files/save-as.ts";
import { plainLog } from "#app/lib/log/classify.ts";

import { openDialog } from "#app/state/notices.ts";
import { log } from "#app/state/run.ts";

import { openFind } from "#app/controllers/log-find.ts";
import { canClearLog } from "#app/controllers/run.ts";

import { Icon } from "#app/ui/controls/Icon.tsx";
import type { MenuItem } from "#app/ui/controls/Menu.tsx";
import { MenuButton } from "#app/ui/controls/Menu.tsx";

function downloadLog() {
  saveAs(new Blob([plainLog(log.value)], { type: "text/plain" }), "dofile.log");
}

const askClearLog = () => {
  openDialog({ d: "clear-log" });
};

const logMenuItems = (): MenuItem[] => [
  { label: "Find", onSelect: () => openFind(null) },
  { label: "Download log", onSelect: downloadLog },
  { label: "Clear log…", danger: true, disabled: !canClearLog(), onSelect: askClearLog },
];

const HeadActions = () => (
  <>
    <button type="button" class="head-link log-link" onClick={(e) => openFind(e.currentTarget as HTMLElement)}>
      Find
    </button>
    <button type="button" class="head-link log-link" onClick={downloadLog}>
      Download log
    </button>
    <button
      type="button"
      class="head-link log-link danger"
      aria-label="Clear log…"
      disabled={!canClearLog()}
      onClick={askClearLog}
    >
      Clear…
    </button>
    <MenuButton label="Log actions" class="head-link icon log-more" items={logMenuItems}>
      <Icon name="more" />
    </MenuButton>
  </>
);

const StripActions = () => (
  <MenuButton label="Log actions" class="head-link strip-actions" items={logMenuItems}>
    <span class="strip-word">Log</span>
    <Icon name="more" />
  </MenuButton>
);

export const LogActions = ({ place }: { place: "head" | "strip" }) =>
  place === "head" ? <HeadActions /> : <StripActions />;
