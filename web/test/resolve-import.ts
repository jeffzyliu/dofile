// Where an import of this project's own code leads, for the tests that read the import graph from source text: a relative
// path, or a named root (package.json, "imports").

import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));

/** The named roots: "#app/" to the folder it stands for. */
export const ROOTS: ReadonlyMap<string, string> = new Map(
  Object.entries<string>(JSON.parse(readFileSync(join(web, "package.json"), "utf8")).imports).map(([key, target]) => {
    assert.ok(key.endsWith("/*") && target.endsWith("/*"), `${key}: this reader knows only "#root/*" to "./folder/*"`);
    return [key.slice(0, -1), resolve(web, target.slice(0, -1))];
  }),
);

/** The file `spec` names when `from` imports it (both absolute paths), or null for a package. Throws when there is no
 *  such file. */
export function resolveImport(from: string, spec: string): string | null {
  let file: string;
  if (spec.startsWith("#")) {
    const root = [...ROOTS.keys()].find((r) => spec.startsWith(r));
    assert.ok(root, `${from}: ${spec} has no root in package.json`);
    file = join(ROOTS.get(root)!, spec.slice(root.length));
  } else if (spec.startsWith(".")) file = resolve(dirname(from), spec);
  else return null;
  assert.ok(existsSync(file) && statSync(file).isFile(), `${from}: cannot resolve ${spec}`);
  return file;
}
