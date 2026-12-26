// `node scripts/start-files.ts [dir]` prints the list for a built editor (default dist/app/), with no build id.
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import type { SnapshotManifest, StartFiles } from "#engine/types.ts";

import type { BuildInputs } from "./build-id.ts";
import { buildId, readManifest, staleness } from "./build-id.ts";
import { EDITOR_OUT } from "./urls.ts";

export const RUNTIME_FILES = ["pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];

// An estimate, as the host decides: brotli at quality 5 is about what a CDN does. A file that does not get smaller (the
// snapshot's are brotli already) is sent as it is.
function compressedSize(bytes: Uint8Array): number {
  const packed = zlib.brotliCompressSync(bytes, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }).length;
  return Math.min(packed, bytes.length);
}

// Paths are relative to `dir`, as the page reads them. No `stamp`: no build id. A null `manifest`: no snapshot.
type PartialStartFiles = Omit<StartFiles, "built" | "buildId" | "snapshot"> & {
  built: number | null;
  buildId: string | null;
  snapshot: StartFiles["snapshot"] | null;
};
export function listStartFiles(
  dir: string,
  { stamp, manifest = readManifest() }: { stamp?: string; manifest?: SnapshotManifest | null } = {},
): PartialStartFiles {
  const files: PartialStartFiles["files"] = [];

  const add = (path: string, download: boolean) => {
    const bytes = readFileSync(`${dir}/${path}`);
    files.push({ path, size: bytes.length, compressed: compressedSize(bytes), download });
  };

  let built: number | null = null;
  let id: string | null = null;
  let snapshot: PartialStartFiles["snapshot"] = null;
  if (manifest) {
    built = manifest.built ?? null;
    id = stamp ? buildId(stamp, manifest) : null;
    snapshot = manifest.files ?? null;
    for (const name of [
      manifest.files?.snapshot.name,
      manifest.files?.bundle.name,
      "dso.json",
      "files.json",
      "pyodide.asm.patched.mjs",
    ]) {
      if (name && existsSync(`${dir}/snapshot/${name}`)) add(`snapshot/${name}`, true);
    }
  }

  for (const name of RUNTIME_FILES) if (existsSync(`${dir}/pyodide/${name}`)) add(`pyodide/${name}`, true);
  if (existsSync(`${dir}/index.html`)) add("index.html", false);
  if (existsSync(`${dir}/assets`)) {
    for (const name of readdirSync(`${dir}/assets`, { recursive: true }).map(String).sort()) {
      if (statSync(`${dir}/assets/${name}`).isFile())
        add(`assets/${name.replaceAll("\\", "/")}`, name.endsWith(".wasm"));
    }
  }

  const sum = (key: "size" | "compressed") => files.reduce((n, f) => n + f[key], 0);

  // not a start file, but part of the size the visitor is told
  const download =
    files.reduce((n, f) => n + (f.download ? f.compressed : 0), 0) + (manifest?.files?.graphics?.size ?? 0);
  return { built, buildId: id, snapshot, files, size: sum("size"), compressed: sum("compressed"), download };
}

// The page reads the download size from its own HTML, so the prompt has it at load, offline too.
export const engineBytesMeta = (bytes: number) => `<meta name="dofile-engine-bytes" content="${bytes}">`;
const META = /\s*<meta name="dofile-engine-bytes" content="\d+">/g;

// With no snapshot the build goes on, and the page then fails with "no snapshot in this build".
export function writeStartFiles(
  dir: string,
  {
    stamp,
    inputs,
    manifest = readManifest(),
  }: { stamp: string; inputs: BuildInputs; manifest?: SnapshotManifest | null },
): PartialStartFiles {
  const stale = manifest && staleness(manifest, inputs);
  if (stale) throw new Error(`start-files: ${stale}`);

  const list = listStartFiles(dir, { stamp, manifest });
  const entry = list.files.find((f) => f.path === "index.html");
  const html = entry ? readFileSync(`${dir}/index.html`, "utf8").replace(META, "") : "";
  if (!html.includes("</head>")) throw new Error(`start-files: no index.html with a <head> in ${dir}`);

  // index.html is not a download file, so the number written into it does not change the number
  const rest = { size: list.size - entry!.size, compressed: list.compressed - entry!.compressed };
  const text = Buffer.from(html.replace("</head>", `  ${engineBytesMeta(list.download)}\n</head>`));
  Object.assign(entry!, { size: text.length, compressed: compressedSize(text) });
  Object.assign(list, { size: rest.size + text.length, compressed: rest.compressed + entry!.compressed });

  writeFileSync(`${dir}/index.html`, text);
  writeFileSync(`${dir}/start-files.json`, JSON.stringify(list));

  // the build's records, not files of the site
  rmSync(`${dir}/snapshot/manifest.json`, { force: true });
  rmSync(`${dir}/stage.json`, { force: true });
  return list;
}

if (import.meta.main) {
  const list = listStartFiles(resolve(process.argv[2] ?? fileURLToPath(new URL(`../${EDITOR_OUT}`, import.meta.url))));
  const mb = (n: number) => (n / 1e6).toFixed(2).padStart(7);

  console.log("on disk  sent (MB)  fetched by download()");
  for (const f of list.files)
    console.log(`${mb(f.size)}  ${mb(f.compressed)}   ${f.download ? "yes" : "no "}  ${f.path}`);

  const part = (label: string, keep: (f: PartialStartFiles["files"][number]) => boolean) => {
    const some = list.files.filter(keep);
    console.log(
      `${mb(some.reduce((n, f) => n + f.size, 0))}  ${mb(some.reduce((n, f) => n + f.compressed, 0))}        ${label}`,
    );
  };

  part("snapshot", (f) => f.path.startsWith("snapshot/"));
  part("runtime", (f) => f.path.startsWith("pyodide/"));
  part("page", (f) => !f.path.startsWith("snapshot/") && !f.path.startsWith("pyodide/"));
  console.log(`${mb(list.size)}  ${mb(list.compressed)}        total (built ${list.built})`);
}
