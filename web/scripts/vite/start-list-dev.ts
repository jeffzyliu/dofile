import { readFileSync } from "node:fs";

import type { BuildInputs } from "../build-id.ts";
import { inputs as readInputs, stageStaleness, staleness } from "../build-id.ts";
import { listStartFiles } from "../start-files.ts";

/**
 * Made again whenever the snapshot was rebuilt, so the server need not restart for that. New wheels do need a restart:
 * this warns once for each reason.
 */
export function startListDev(publicDir: string, stamp: string, inputs: () => BuildInputs): () => string {
  let list = { key: "", json: "" };
  let warned: string | null = null;
  return () => {
    let stale: string | null;
    try {
      stale = stageStaleness(readInputs(), publicDir);
    } catch (e) {
      stale = e instanceof Error ? e.message : String(e); // no wheel in .wheel/ any more
    }

    if (stale && stale !== warned) console.warn(`[dofile] ${stale}, then restart \`npm run dev\``);
    warned = stale;

    let key = "";
    try {
      key = readFileSync(`${publicDir}/snapshot/manifest.json`, "utf8");
    } catch {
      /* no snapshot: the list says so */
    }

    if (key !== list.key || !list.json) {
      const manifest = key ? JSON.parse(key) : null;

      // the page only says "updated"; this says which side is old, the snapshot or this server
      if (manifest && staleness(manifest, inputs())) {
        console.warn(
          `[dofile] ${staleness(manifest, readInputs()) ?? "the snapshot is newer than this dev server's page: restart the dev server"}`,
        );
      }

      list = { key, json: JSON.stringify(listStartFiles(publicDir, { stamp, manifest })) };
    }
    return list.json;
  };
}
