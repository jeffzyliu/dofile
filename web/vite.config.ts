import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { UserConfig } from "vite";
import { defineConfig, searchForWorkspaceRoot } from "vite";

import type { BuildInputs } from "./scripts/build-id.ts";
import { about, buildId, inputs as readInputs, stageStaleness } from "./scripts/build-id.ts";
import { SITE_FILES } from "./scripts/site-pages.ts";
import {
  DEV_EDITOR_PORT,
  DEV_SITE_PORT,
  devURL,
  EDITOR_OUT,
  EDITOR_URL,
  SITE_OUT,
  SITE_URL,
  URLS_MISSING,
} from "./scripts/urls.ts";
import {
  crossOriginIsolation,
  editorOut,
  editorPreview,
  lint,
  startFiles,
  startFilesDev,
} from "./scripts/vite/editor-plugins.ts";
import { canonical, siteFiles, sitePages, sitePagesDev, sitePreview } from "./scripts/vite/site-plugins.ts";
import { startListDev } from "./scripts/vite/start-list-dev.ts";

// Two builds make the site: the editor, then the landing and commands pages (`--mode site`), which say the editor's
// download size and so come second.

// Read only when a command needs it: a preview has no wheel.
let read: BuildInputs | undefined;
const inputs = () => (read ??= readInputs());
// One for each build or dev-server start: the page's build id and the one in start-files.json are both made with it.
const stamp = randomUUID();

const publicDir = fileURLToPath(new URL("./public", import.meta.url));
const siteDir = fileURLToPath(new URL(`./${SITE_OUT}`, import.meta.url));
// `vite build --outDir` may move the editor's build; DOFILE_EDITOR_DIR names one built elsewhere
const editorDefault = fileURLToPath(new URL(`./${EDITOR_OUT}`, import.meta.url));
const editorSource = resolve(process.env.DOFILE_EDITOR_DIR ?? editorDefault);
const devList = startListDev(publicDir, stamp, inputs);

const site = (): UserConfig => ({
  appType: "mpa", // a path that is no file is a 404: never the editor in its place
  base: "/",
  // The two dev servers start together. With one cache folder, the one that wrote its dependencies last replaced the
  // other's, whose page then got 504s and stayed blank.
  cacheDir: "node_modules/.vite-site",
  server: { port: DEV_SITE_PORT, strictPort: true },
  publicDir: false, // the editor's public files (snapshot, runtime, wheels) are its own build's
  build: {
    outDir: siteDir,
    emptyOutDir: true,
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: Object.fromEntries(
        Object.keys(SITE_FILES).map((p) => [
          p.replace(/\.html$/, ""),
          fileURLToPath(new URL(`./${p}`, import.meta.url)),
        ]),
      ),
    },
  },
  plugins: [
    sitePagesDev((host) => devURL(host, DEV_EDITOR_PORT)),
    sitePages(editorSource, inputs, devList),
    siteFiles(siteDir, editorSource),
    canonical,
    sitePreview,
  ],
});

const out = editorOut(editorDefault);
const editor = (dev: boolean): UserConfig => {
  const now = inputs();
  const unstaged = stageStaleness(now);
  if (unstaged) throw new Error(unstaged);

  const extraWheels = Object.keys(now.extraWheels);
  return {
    // a missing page is a 404, never the editor in its place
    appType: "mpa",
    base: "/",
    server: {
      port: DEV_EDITOR_PORT,
      strictPort: true,
      // In a worktree, node_modules may be a symlink to the main checkout's. Vite then serves brotli-wasm's .wasm by
      // its real path, outside the default allow list (403).
      fs: {
        allow: [
          searchForWorkspaceRoot(fileURLToPath(new URL(".", import.meta.url))),
          realpathSync(fileURLToPath(new URL("./node_modules", import.meta.url))),
        ],
      },
    },
    build: { outDir: editorDefault, emptyOutDir: true },
    define: {
      __WHEEL__: JSON.stringify(now.wheel),
      __EXTRA_WHEELS__: JSON.stringify(extraWheels),
      __BUILD_ID__: JSON.stringify(buildId(stamp, now)),
      __PYODIDE__: JSON.stringify(`https://cdn.jsdelivr.net/pyodide/v${now.pyodide}/full/`),
      __ABOUT__: JSON.stringify(about(now)),
      // null in dev, where the page finds the pages' server at its own host name
      __SITE_URL__: JSON.stringify(dev ? null : (SITE_URL ?? null)),
      __DEV_SITE_PORT__: JSON.stringify(DEV_SITE_PORT),
    },
    plugins: [
      out.plugin,
      crossOriginIsolation,
      lint(),
      sitePages(editorSource, inputs, devList),
      canonical,
      startFilesDev(devList),
      startFiles(out.dir, stamp, now),
    ],
    // both load a wasm file by URL, which pre-bundling breaks
    optimizeDeps: { exclude: ["pyodide", "brotli-wasm"] },
    // One file for the worker, no chunks. A chunk imports helpers from the worker's entry file, and iOS Safari then
    // runs the entry a second time as another module. That copy takes over onmessage, so later messages reach a worker
    // that never got "mount".
    worker: { format: "es", rollupOptions: { output: { inlineDynamicImports: true } } },
  };
};

const editorPreviewConfig = (): UserConfig => ({
  appType: "mpa",
  base: "/",
  build: { outDir: editorDefault },
  plugins: [editorPreview],
});

export default defineConfig(({ command, mode, isPreview }) => {
  if (command === "build" && !(SITE_URL && EDITOR_URL)) throw new Error(URLS_MISSING);
  return mode === "site" ? site() : isPreview ? editorPreviewConfig() : editor(command === "serve");
});
