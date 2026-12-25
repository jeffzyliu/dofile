// The editor page: builds the transport, the engine lock and the controllers, and renders the layout. It is the only
// module that constructs or connects anything (test/imports.test.ts checks it).
import "./styles/ui.css";
import "./styles/app.css";

import { effect } from "@preact/signals";
import { render } from "preact";

import { startClock } from "#app/state/clock.ts";
import * as Layout from "#app/state/layout.ts";
import { startTheme } from "#app/state/theme.ts";

import { startDocuments, tabs } from "#app/controllers/documents.ts";
import { connectEngine, connectRun, lost, open } from "#app/controllers/engine.ts";
import { connectFiles } from "#app/controllers/files.ts";
import { handlers } from "#app/controllers/run.ts";
import { store } from "#app/controllers/store.ts";
import { watchViewport } from "#app/controllers/viewport.ts";
import { watchWakeLock } from "#app/controllers/wakelock.ts";
import { EngineClient } from "#engine/client.ts";
import { engineLock } from "#engine/lock.ts";
import { capLine } from "#engine/memcap.ts";

import { App } from "#app/views/App.tsx";

import { brotli, kbLog, memcap, snapshotStart, testMode } from "#app/env.ts";

const here = (path: string) => new URL(`${import.meta.env.BASE_URL}${path}`, location.href).href;

const client = new EngineClient({
  createWorker: () => new Worker(new URL("./engine/worker.ts", import.meta.url), { type: "module" }),
  wheel: here(__WHEEL__),
  extraWheels: __EXTRA_WHEELS__.map(here),
  buildId: __BUILD_ID__,
  // the snapshot start takes Pyodide's runtime from the page's own origin; ?snapshot=0 uses the CDN
  indexURL: snapshotStart ? here("pyodide/") : __PYODIDE__,
  store,
  startFiles: here("start-files.json"),
  // no fallback when the snapshot is missing or stale: the engine is `failed`, with the cause
  snapshotURL: snapshotStart ? here("snapshot/") : undefined,
  brotli,
  memcap: memcap.mib,
});
console.info(capLine(memcap));

startTheme();
startClock();
startDocuments();
const narrow = matchMedia("(max-width: 699.98px)");
const fit = () => {
  Layout.setLayout(narrow.matches ? "phone" : "desktop");
};
fit();
narrow.addEventListener("change", fit);

const viewport = watchViewport({ enabled: () => Layout.isPhone.value });
effect(() => {
  Layout.isPhone.value;
  viewport.update();
});
// Without ?kblog the overlay's module is not loaded.
if (kbLog) void import("#app/dev/keyboard-log.ts").then((m) => m.showKbLog());

watchWakeLock();
addEventListener("beforeunload", (e) => {
  if (tabs.value.some((t) => t.dirty)) e.preventDefault();
});

connectFiles(store);
connectRun(handlers);
connectEngine({
  client,
  lock: engineLock({ onLost: lost }),
  snapshotStart,
  manual: testMode === "manual",
});

// The test hook and what only it needs (the tab seeds, <html data-engine>): a module loaded only with ?test in the URL.
// With ?test=manual the page starts no engine until the test calls start().
if (testMode !== null) (await import("#app/dev/test-hook.ts")).installTestHook(client);

render(<App />, document.getElementById("app")!);
open();
