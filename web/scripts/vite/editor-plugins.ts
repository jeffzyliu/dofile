import { writeFileSync } from "node:fs";

import type { Plugin } from "vite";
import checker from "vite-plugin-checker";

import type { BuildInputs } from "../build-id.ts";
import { headersFile } from "../site-pages.ts";
import { engineBytesMeta, writeStartFiles } from "../start-files.ts";
import { PRODUCTION } from "../urls.ts";
import { hideHeadersFile, isolate, slash } from "./headers.ts";
import { outDirOf } from "./paths.ts";
import { isSitePage } from "./site-plugins.ts";

/** `vite build --outDir` may move it, so `dir()` is right only once the build has started. */
export function editorOut(defaultDir: string): { plugin: Plugin; dir: () => string } {
  let out = defaultDir;
  return {
    plugin: {
      name: "editor-out",
      apply: "build",
      configResolved(config) {
        out = outDirOf(config);
      },
    },
    dir: () => out,
  };
}

export const crossOriginIsolation: Plugin = {
  name: "cross-origin-isolation",
  // before the checker, which is "pre" too: its error panel is a frame, which the isolated page refuses without the
  // headers
  enforce: "pre",
  configureServer: (server) => {
    server.middlewares.use(isolate);
  },
};

export const lint = () =>
  checker({
    biome: {
      command: "lint",
      watchPath: ["src", "test", "e2e", "scripts"],
      dev: { logLevel: ["error", "warning"] },
    },
    overlay: { initialIsOpen: "error" },
  });

export const startFilesDev = (devList: () => string): Plugin => ({
  name: "start-files-dev",
  apply: "serve",
  configureServer: (server) => {
    server.middlewares.use("/start-files.json", (_req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(devList());
    });
  },
  transformIndexHtml: (html, ctx) =>
    isSitePage(ctx.path)
      ? html
      : html.replace("</head>", `  ${engineBytesMeta(JSON.parse(devList()).download)}\n</head>`),
});

export const startFiles = (out: () => string, stamp: string, inputs: BuildInputs): Plugin => ({
  name: "start-files",
  apply: "build",
  closeBundle(error?: Error) {
    if (error) return;
    writeStartFiles(out(), { stamp, inputs });
    writeFileSync(`${out()}/_headers`, headersFile("/", !PRODUCTION));
  },
});

export const editorPreview: Plugin = {
  name: "editor-preview",
  configurePreviewServer: (server) => {
    server.middlewares.use(isolate);
    server.middlewares.use(slash());
    hideHeadersFile(server.middlewares);
  },
};
