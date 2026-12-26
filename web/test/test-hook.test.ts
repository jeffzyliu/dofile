import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const read = (path: string) => readFileSync(join(src, path), "utf8");
const walk = (dir: string): string[] =>
  readdirSync(join(src, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(dir, e.name)] : [],
  );
const all = walk(".");

const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
const names = (text: string, name: string) =>
  new RegExp(`(?:\\bfrom\\s*|\\bimport\\s*\\(?\\s*)["'][^"']*/${name}(?:\\.ts)?["']`).test(text);
const importers = (name: string) => all.filter((f) => names(code(read(f)), name));

test("only main.tsx's flagged dynamic import reaches the test hook module", () => {
  assert.deepEqual(importers("test-hook"), ["main.tsx"]);

  const main = code(read("main.tsx"));
  assert.match(
    main,
    /if \(testMode !== null\) \(await import\("#app\/dev\/test-hook\.ts"\)\)\.installTestHook\(client\)/,
  );
  assert.equal(main.match(/test-hook/g)?.length, 1, "main.tsx names it once, in the flagged dynamic import");

  assert.deepEqual(importers("seeds"), ["app/dev/test-hook.ts"]);
  assert.deepEqual(importers("hook-state"), ["app/dev/test-hook.ts"]);
});

test("nothing but the test hook module writes <html data-engine> or window.__dofile", () => {
  for (const pattern of [/dataset\.engine|dataset\[|["'`]data-engine["'`]/, /__dofile/]) {
    const files = all.filter((f) => pattern.test(code(read(f))));
    assert.deepEqual(
      files.map((f) => relative(".", f)),
      ["app/dev/test-hook.ts"],
      String(pattern),
    );
  }
});
