// `node scripts/build-id.ts [--warn]` exits 1, with the reason, when public/snapshot/ is not of this checkout's wheels,
// Pyodide and SNAPSHOT_ settings (those that are set). `--warn` is for `npm run dev`, which starts anyway.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { About, SnapshotManifest } from "#engine/types.ts";

import { extraWheelsDir, wheels } from "./lib/wheels.ts";

/** `extraWheels`: file name -> SHA-256. */
export interface BuildInputs {
  wheel: string;
  wheelHash: string;
  extraWheels: Record<string, string>;
  pyodide: string;
}

/**
 * `optimize`: PYTHONOPTIMIZE (2 strips docstrings and asserts). `quality`: Brotli's. `noMpl`: matplotlib is left out of
 * the heap. `trampoline`: Pyodide's own choice is kept.
 */
export interface SnapshotKnobs {
  quality: number;
  optimize: 0 | 2;
  noMpl: boolean;
  trampoline: boolean;
}

const KNOB_ENV = {
  quality: "SNAPSHOT_QUALITY",
  optimize: "SNAPSHOT_STRIP_DOCS",
  noMpl: "SNAPSHOT_NO_MPL",
  trampoline: "SNAPSHOT_TRAMPOLINE",
} as const satisfies Record<keyof SnapshotKnobs, string>;

export function knobs(env: NodeJS.ProcessEnv = process.env): SnapshotKnobs {
  return {
    quality: env.SNAPSHOT_QUALITY === undefined ? 11 : Number(env.SNAPSHOT_QUALITY),
    optimize: env.SNAPSHOT_STRIP_DOCS === "0" ? 0 : 2,
    noMpl: env.SNAPSHOT_NO_MPL !== "0",
    trampoline: env.SNAPSHOT_TRAMPOLINE === "1",
  };
}

/** A check holds a snapshot only to the settings that are set: CI builds at quality 5 and must pass. */
export function askedKnobs(env: NodeJS.ProcessEnv = process.env): Partial<SnapshotKnobs> {
  const all = knobs(env);
  const asked: Partial<SnapshotKnobs> = {};
  for (const k of Object.keys(KNOB_ENV) as (keyof SnapshotKnobs)[])
    if (env[KNOB_ENV[k]] !== undefined) Object.assign(asked, { [k]: all[k] });
  return asked;
}

const web = new URL("..", import.meta.url);
export const publicDir = fileURLToPath(new URL("public", web));
export const snapshotDir = `${publicDir}/snapshot`;
const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

export function inputs(): BuildInputs {
  const { dir, dofile: wheel, extras } = wheels();
  const extraWheels: Record<string, string> = {};
  for (const f of extras) extraWheels[f] = sha256(`${extraWheelsDir}/${f}`);
  const pyodide = JSON.parse(readFileSync(new URL("node_modules/pyodide/package.json", web), "utf8")).version;
  return { wheel, wheelHash: sha256(`${dir}/${wheel}`), extraWheels, pyodide };
}

export function about(
  { wheel }: Pick<BuildInputs, "wheel"> = inputs(),
): Pick<About, "dofile" | "engine_commit" | "stata_version"> {
  const version = wheel.split("-")[1]; // {name}-{version}-{python}-{abi}-{platform}.whl
  if (!wheel.startsWith("dofile-") || !version)
    throw new Error(`cannot read the version from the wheel's name: ${wheel}`);
  const stamp = readFileSync(new URL("../src/dofile/_vendor/opendta/VENDORED", web), "utf8");
  return { dofile: version, engine_commit: /^commit: (\S+)$/m.exec(stamp)?.[1] ?? null, stata_version: 14 };
}

/** A record with no `extraWheels` hashes them as null, so its id is never a page's. */
export function buildId(
  stamp: string,
  {
    wheelHash,
    extraWheels,
    pyodide,
  }: Pick<BuildInputs, "wheelHash" | "pyodide"> & { extraWheels?: BuildInputs["extraWheels"] },
): string {
  const extra = extraWheels
    ? Object.keys(extraWheels)
        .sort()
        .map((name) => [name, extraWheels[name]])
    : null;
  return createHash("sha256")
    .update(JSON.stringify([stamp, wheelHash, extra, pyodide]))
    .digest("hex");
}

function differences(what: string, record: Partial<BuildInputs>, current: BuildInputs): string[] {
  const why: string[] = [];
  if (record.wheelHash !== current.wheelHash)
    why.push(
      `the dofile wheel differs (${what} ${record.wheelHash?.slice(0, 12)}, build ${current.wheelHash.slice(0, 12)})`,
    );

  if (!record.extraWheels) why.push(`the ${what} has no record of the extra wheels`);
  else {
    const names = [...new Set([...Object.keys(record.extraWheels), ...Object.keys(current.extraWheels)])].sort();
    for (const n of names) {
      if (record.extraWheels[n] !== current.extraWheels[n]) {
        why.push(
          `the extra wheel ${n} differs (${what} ${record.extraWheels[n]?.slice(0, 12) ?? "none"}, build ${current.extraWheels[n]?.slice(0, 12) ?? "none"})`,
        );
      }
    }
  }

  if (record.pyodide !== current.pyodide)
    why.push(`the Pyodide version differs (${what} ${record.pyodide}, build ${current.pyodide})`);
  return why;
}

/** Null: the snapshot is current. */
export function staleness(
  record: Partial<BuildInputs> & Partial<SnapshotKnobs>,
  current: BuildInputs,
  asked: Partial<SnapshotKnobs> = {},
): string | null {
  const why = differences("snapshot", record, current);
  for (const k of Object.keys(asked) as (keyof SnapshotKnobs)[])
    if (record[k] !== asked[k])
      why.push(`the snapshot was built with ${k} ${record[k] ?? "(not recorded)"}, ${asked[k]} was asked for`);
  return why.length ? `the snapshot is stale: ${why.join("; ")}. Run \`npm run snapshot\` in web/` : null;
}

/** `files`: bytes by path under public/. */
export interface StageRecord extends BuildInputs {
  files: Record<string, number>;
}

/** Null: the staged files are current. */
export function stageStaleness(current: BuildInputs, dir: string = publicDir): string | null {
  const fix = "Run `npm run stage` in web/";
  let record: Partial<StageRecord>;
  try {
    record = JSON.parse(readFileSync(`${dir}/stage.json`, "utf8"));
  } catch {
    return `nothing is staged in ${dir} (no readable stage.json). ${fix}`;
  }

  const why = differences("staged", record, current);
  for (const [path, size] of Object.entries(record.files ?? {})) {
    const have = existsSync(`${dir}/${path}`) ? statSync(`${dir}/${path}`).size : null;
    if (have === null) why.push(`${path} is missing`);
    else if (have !== size) why.push(`${path} is ${have} bytes, staged as ${size}`);
  }
  return why.length ? `the staged files are stale: ${why.join("; ")}. ${fix}` : null;
}

export function readManifest(dir: string = snapshotDir): SnapshotManifest | null {
  return existsSync(`${dir}/manifest.json`) ? JSON.parse(readFileSync(`${dir}/manifest.json`, "utf8")) : null;
}

if (import.meta.main) {
  const record = readManifest();
  const why = record
    ? staleness(record, inputs(), askedKnobs())
    : `no snapshot in ${snapshotDir}. Run \`npm run snapshot\` in web/`;
  if (why) {
    console.log(process.argv.includes("--warn") ? `warning: ${why}` : why);
    process.exit(1);
  }
  console.log(`the snapshot in ${snapshotDir} is of this checkout's wheels and Pyodide ${record!.pyodide}`);
}
