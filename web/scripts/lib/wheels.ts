// `npm run wheel` builds into web/.wheel/, so that the release wheels in the repository's dist/ stay.
import { readdirSync } from "node:fs";

import { web } from "./paths.ts";

export const wheelDir = `${web}/.wheel`;
export const extraWheelsDir = `${web}/wheels`;

const list = (dir: string) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".whl"))
    .sort();

export function wheels(dir = wheelDir) {
  const dofile = list(dir).at(-1);
  if (!dofile) throw new Error(`no wheel in ${dir}: run \`npm run wheel\``);
  return { dir, dofile, extras: list(extraWheelsDir) };
}
