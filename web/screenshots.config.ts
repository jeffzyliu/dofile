import { resolve } from "node:path";

import { defineConfig, devices } from "@playwright/test";

import { LOCAL_EDITOR_URL } from "./scripts/urls.ts";

// Not part of `npm run e2e` or CI. scripts/shots.ts sets SHOTS_APP (the build to serve) and SHOTS_DIR (the baseline).
const app = resolve(process.env.SHOTS_APP ?? ".");
const port = process.env.E2E_PORT ?? "4173";
const baseline = resolve(process.env.SHOTS_DIR ?? `.shots/${port}/baseline`);
// without the rasterizer flags, rounded corners antialias differently from run to run
const FLAGS = [
  "--font-render-hinting=none",
  "--force-color-profile=srgb",
  "--hide-scrollbars",
  "--num-raster-threads=1",
  "--disable-skia-runtime-opts",
  "--disable-partial-raster",
  "--disable-gpu-rasterization",
];
const editorPort = Number(new URL(LOCAL_EDITOR_URL).port);

export default defineConfig({
  testDir: "screenshots",
  globalSetup: "./screenshots/global-setup.ts",
  timeout: 600_000, // the engine walk starts an engine
  workers: 1, // the engine's memory and the pixels must not depend on a neighbour
  retries: 0, // a state that differs once is a finding, not a flake to retry away
  reporter: "list",
  outputDir: resolve(baseline, "..", "results"),
  snapshotPathTemplate: `${baseline}/{projectName}/{arg}{ext}`,
  // At the default threshold (0.2) a change of 2-3 levels in --accent passed every shot. A shot's own allowance is in
  // shots.spec.ts (ALLOW).
  expect: { toHaveScreenshot: { animations: "disabled", caret: "hide", scale: "css", threshold: 0, maxDiffPixels: 0 } },
  use: { baseURL: LOCAL_EDITOR_URL, reducedMotion: "reduce" },
  webServer: {
    command: `npx vite preview --port ${editorPort} --strictPort`,
    cwd: app,
    port: editorPort,
    reuseExistingServer: false,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], launchOptions: { args: FLAGS } } },
    { name: "iphone", use: { ...devices["iPhone 15"], navigationTimeout: 60_000 } },
  ],
});
