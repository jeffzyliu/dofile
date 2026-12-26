// `npm run stage` builds the wheel first; this alone stages the one already in .wheel/. Pyodide's runtime is staged
// because the snapshot start takes it from the page's own origin (the normal boot takes it from the CDN).
import { copyFileSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";

import type { BuildInputs, StageRecord } from "./build-id.ts";
import { inputs, publicDir } from "./build-id.ts";
import { web } from "./lib/paths.ts";
import { extraWheelsDir, wheelDir } from "./lib/wheels.ts";
import { RUNTIME_FILES } from "./start-files.ts";

/**
 * The record goes first and comes back last, so a stage that died half-way leaves none. Old wheels are removed, or they
 * would be deployed with the page.
 */
export function stage(dir: string = publicDir, current: BuildInputs = inputs()): StageRecord {
  rmSync(`${dir}/stage.json`, { force: true });
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (f.endsWith(".whl")) rmSync(`${dir}/${f}`);
  rmSync(`${dir}/pyodide`, { recursive: true, force: true });
  mkdirSync(`${dir}/pyodide`);

  const copies: [from: string, path: string][] = [
    [`${wheelDir}/${current.wheel}`, current.wheel],
    ...Object.keys(current.extraWheels).map((f): [string, string] => [`${extraWheelsDir}/${f}`, f]),
    ...RUNTIME_FILES.map((f): [string, string] => [`${web}/node_modules/pyodide/${f}`, `pyodide/${f}`]),
  ];

  const files: Record<string, number> = {};
  for (const [from, path] of copies) {
    copyFileSync(from, `${dir}/${path}`);
    files[path] = statSync(`${dir}/${path}`).size;
  }

  const record = { ...current, files };
  writeFileSync(`${dir}/stage.json`, JSON.stringify(record));
  return record;
}

if (import.meta.main) {
  const record = stage();
  console.log(
    `staged ${Object.keys(record.files).length} files in ${publicDir}: ${record.wheel}, Pyodide ${record.pyodide}`,
  );
}
