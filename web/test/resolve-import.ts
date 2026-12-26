import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));

/** `tail`: what the root adds after the name (for `#views/`, the entry). */
export const ROOTS: ReadonlyMap<string, { dir: string; tail: string }> = new Map(
  Object.entries<string>(JSON.parse(readFileSync(join(web, "package.json"), "utf8")).imports).map(([key, target]) => {
    const [dir, tail, ...more] = target.split("*");
    assert.ok(key.endsWith("/*") && tail !== undefined && !more.length, `${key}: this reader knows only "#root/*"`);
    return [key.slice(0, -1), { dir: resolve(web, dir), tail }];
  }),
);

/** Null for a package. Throws when there is no such file. */
export function resolveImport(from: string, spec: string): string | null {
  let file: string;
  if (spec.startsWith("#")) {
    const root = [...ROOTS].find(([name]) => spec.startsWith(name));
    assert.ok(root, `${from}: ${spec} has no root in package.json`);
    const [name, { dir, tail }] = root;
    file = join(dir, spec.slice(name.length) + tail);
  } else if (spec.startsWith(".")) file = resolve(dirname(from), spec);
  else return null;

  assert.ok(existsSync(file) && statSync(file).isFile(), `${from}: cannot resolve ${spec}`);
  return file;
}
