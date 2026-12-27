// The "other tab" dialog focuses "Close editor" first: taking over ends the other tab's engine and its data, so a stray
// Enter must not do it. The button goes to the landing page, since a page may close only a tab that a script opened.

import type { DialogOf, Stage } from "#app/types.ts";

import { beforeDownload, engineLoading, engineStarting } from "#app/lib/engine/predicates.ts";
import { ofTotal, SLOW_START, secs, stageNow, stagesOf } from "#app/lib/engine/status-words.ts";
import { megabytes } from "#app/lib/files/bytes.ts";

import { isStartSlow } from "#app/state/clock.ts";
import { engine, engineBytes, graphicsPart } from "#app/state/engine.ts";
import { closeDialog } from "#app/state/notices.ts";

import * as eng from "#app/controllers/engine.ts";

import { Dialog } from "#app/ui/controls/Dialog.tsx";

import { LANDING_URL, snapshotStart } from "#app/env.ts";

import { useNow } from "./download-clock.ts";

// the graphics part counts too, though it arrives after the start
const size = engineBytes ? `${megabytes(engineBytes, 0)} MB` : null;

function ProgressDialog() {
  const st = engine.value;
  const busy = engineStarting(st);
  const now = useNow(busy);

  const close = () => {
    closeDialog();
  };

  const stages = stagesOf(snapshotStart);
  const pct = st.s === "downloading" && st.total ? Math.min(100, (100 * st.received) / st.total) : null;
  const current: Stage | null = st.s === "downloading" ? "download" : busy ? st.stage : null;
  const done = engineLoading(st) ? st.done : {};
  const elapsedS = busy ? Math.max(0, (now - st.t0) / 1000) : 0;
  const stepNo = current ? stages.indexOf(current) + 1 : 0;

  const part = graphicsPart.value;
  const later = part && part.state !== "landed" ? `${megabytes(part.total, 1)} MB` : null;
  return (
    <Dialog
      key="progress"
      title="Getting the engine ready"
      onCancel={close}
      actions={
        <>
          {st.s === "downloading" && (
            <button type="button" class="btn quiet" onClick={eng.stopDownload}>
              Stop download
            </button>
          )}
          {isStartSlow.value && (
            <button type="button" class="btn quiet" onClick={() => location.reload()}>
              Reload the page
            </button>
          )}
          <span class="spacer" />
          <button type="button" class="btn" data-autofocus onClick={close}>
            Edit files while it loads
          </button>
        </>
      }
    >
      {st.s === "downloading" ? (
        <>
          <div class="row">
            <b>Downloading</b>
            <span class="spacer" />
            <span>{st.total ? `${ofTotal(st.received, st.total)} · ${secs(elapsedS)}` : secs(elapsedS)}</span>
          </div>
          <div
            class="progress"
            role="progressbar"
            aria-label="Download"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(pct ?? 0)}
            aria-valuetext={`${stageNow.download}, step 1 of ${stages.length}`}
          >
            <i style={{ width: `${pct ?? 0}%` }} />
          </div>
          {later && <p class="meta">{`+ ${later} of graphics after the start`}</p>}
        </>
      ) : current ? (
        <div class="row">
          <b>{stageNow[current]}</b>
          <span class="spacer" />
          <span>
            step {stepNo} of {stages.length} · {secs((done[current] ?? 0) + elapsedS)}
          </span>
        </div>
      ) : null}
      {current && (
        <ol class="stages">
          {stages.map((s) => {
            const finished = done[s] !== undefined && s !== current;
            const when =
              s === "download" && st.s === "downloading" && st.total
                ? ofTotal(st.received, st.total)
                : finished
                  ? s === "download" && size && !part
                    ? `${size} · ${secs(done[s] ?? 0)}`
                    : secs(done[s] ?? 0)
                  : null;
            return (
              <li class={finished ? "done" : s === current ? "now" : "todo"}>
                {finished ? <span class="ico i-check" aria-hidden="true" /> : <span class="spin" aria-hidden="true" />}
                {stageNow[s]}
                {when && <span class="when">{when}</span>}
              </li>
            );
          })}
        </ol>
      )}
      {isStartSlow.value && (
        <p>
          <b>{SLOW_START.head}</b> {SLOW_START.rest}
        </p>
      )}
    </Dialog>
  );
}

export function DownloadDialog(_: { dialog: DialogOf<"download"> }) {
  if (beforeDownload(engine.value)) {
    return (
      <Dialog
        key="ask"
        title="Download the engine?"
        describedBy="download-what"
        actions={
          <>
            <button type="button" class="btn" onClick={eng.decline}>
              Not now
            </button>
            <button
              type="button"
              class="btn primary"
              data-autofocus
              onClick={() => {
                eng.start();
              }}
            >
              {size ? `Download ${size}` : "Download"}
            </button>
          </>
        }
      >
        <p id="download-what">
          dofile runs your code inside this page, so the first time your browser downloads the engine
          {size ? (
            <>
              : <b>about {size}</b>
            </>
          ) : null}
          . Later visits use the copy your browser keeps and start in a few seconds.
        </p>
        <p class="meta">
          On a phone, Wi-Fi is best. Your files stay in this browser; they are never sent anywhere. Visits to this page
          are counted.
        </p>
      </Dialog>
    );
  }
  return <ProgressDialog />;
}

export function OtherTabDialog(_: { dialog: DialogOf<"other-tab"> }) {
  const inProgress = engine.value.s === "other-tab-taking";
  return (
    <Dialog
      title="dofile is open in another tab"
      role="alertdialog"
      describedBy="other-tab-why"
      actions={
        <>
          <button
            type="button"
            class="btn"
            data-autofocus
            onClick={() => {
              location.assign(LANDING_URL);
            }}
          >
            Close editor
          </button>
          <button
            type="button"
            class={`btn primary${inProgress ? " off" : ""}`}
            aria-disabled={inProgress ? "true" : undefined}
            onClick={() => {
              if (!inProgress) eng.takeOver();
            }}
          >
            Use dofile in this tab
          </button>
        </>
      }
    >
      <p id="other-tab-why">
        Only one tab can use your files at a time, so they are not overwritten. The other tab keeps its data until you
        take over here.
      </p>
    </Dialog>
  );
}
