// scripts/snapshot-inputs.txt is the one list of what the memory snapshot is made of and checked by; web.yml (the
// snapshot job's trigger) and .github/actions/build-web (the cache key) read it through snapshot-inputs.sh. Needs a git
// checkout.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";

import { repo, web } from "../scripts/lib/paths.ts";
import { resolveImport } from "./resolve-import.ts";

const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: repo, encoding: "utf8" }).split("\n").filter(Boolean);
const text = (path: string) => readFileSync(`${repo}/${path}`, "utf8");

const sections: Record<string, string[]> = {};
let section = "";
for (const line of text("web/scripts/snapshot-inputs.txt").split("\n")) {
  if (!line.trim() || line.startsWith("#")) continue;
  const head = /^\[(\w+)\]$/.exec(line);
  if (head) {
    section = head[1]!;
    sections[section] = [];
  } else sections[section]!.push(line);
}

test("the table has its two sections, and every pathspec in it names a tracked file", () => {
  assert.deepEqual(Object.keys(sections), ["build", "check"]);
  for (const spec of Object.values(sections).flat())
    assert.notEqual(
      git("ls-files", "--", spec).length,
      0,
      `${spec} matches no tracked file (a typo gives a weaker key, silently)`,
    );
});

test("the shell reader gives the table's pathspecs, and the workflows keep no list of their own", () => {
  const read = (what: string) =>
    execFileSync("sh", [`${web}/scripts/snapshot-inputs.sh`, what], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean);

  assert.deepEqual(read("build"), sections.build);
  assert.deepEqual(read("all"), [...sections.build!, ...sections.check!]);
  assert.match(read("key").join(""), /^[0-9a-f]{64}$/);

  const workflow = text(".github/workflows/web.yml");
  assert.match(workflow, /snapshot-inputs\.sh all/);
  assert.doesNotMatch(workflow, /ENGINE/, "web.yml reads the table, not a regex of its own");

  const action = text(".github/actions/build-web/action.yml");
  assert.match(action, /snapshot-inputs\.sh key/);
  assert.doesNotMatch(action, /hashFiles\(/, "the cache key is the table's, not a list of its own");
});

test("every file make-snapshot.ts runs is in the build section: what it imports, and what those import", () => {
  const built = new Set(git("ls-files", "--", ...sections.build!));
  const seen = new Set<string>();
  const missing: string[] = [];

  const visit = (file: string) => {
    const path = relative(repo, file);
    if (seen.has(path)) return;
    seen.add(path);
    if (!built.has(path)) missing.push(path);

    // an import of our own code that is not type-only (a type is erased: it cannot change the snapshot)
    for (const m of text(path).matchAll(
      /^(?:import|export)\s+(?!type\b)[^;]*?from\s+"([.#][^"]+)"|\bimport\("([.#][^"]+)"\)/gm,
    ))
      visit(resolveImport(file, (m[1] ?? m[2])!)!);
  };

  visit(resolve(web, "scripts/make-snapshot.ts"));
  assert.ok(seen.has("web/src/engine/snapshot.ts"), "the walk follows an import through a named root");
  assert.deepEqual(missing, [], "add each to [build] in web/scripts/snapshot-inputs.txt (it changes the snapshot)");
});

test("the cache key fails, with a message, outside a git checkout: never a constant key", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "dofile-key-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(`${dir}/web/scripts`, { recursive: true });
  for (const f of ["snapshot-inputs.sh", "snapshot-inputs.txt"])
    copyFileSync(`${web}/scripts/${f}`, `${dir}/web/scripts/${f}`);

  const r = spawnSync("sh", [`${dir}/web/scripts/snapshot-inputs.sh`, "key"], { encoding: "utf8" });
  assert.notEqual(r.status, 0);
  assert.equal(r.stdout, "", "no hash printed");
  assert.match(r.stderr, /not a git checkout/);
});

test("the cache key hashes each file's sha256sum line; a file that cannot be hashed fails it: never a key without that file", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "dofile-key-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(`${dir}/web/scripts`, { recursive: true });
  copyFileSync(`${web}/scripts/snapshot-inputs.sh`, `${dir}/web/scripts/snapshot-inputs.sh`);
  writeFileSync(`${dir}/web/scripts/snapshot-inputs.txt`, "[build]\na.txt\nb.txt\n");
  for (const f of ["a.txt", "b.txt"]) writeFileSync(`${dir}/${f}`, f);
  const noHooks = ["-c", "core.hooksPath=/dev/null"]; // the developer's own would run here too
  execFileSync("git", [...noHooks, "init", "-q"], { cwd: dir });
  execFileSync("git", [...noHooks, "add", "."], { cwd: dir });

  const key = () => spawnSync("sh", [`${dir}/web/scripts/snapshot-inputs.sh`, "key"], { encoding: "utf8" });
  const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

  assert.equal(key().stdout, `${sha256(["a.txt", "b.txt"].map((f) => `${sha256(f)}  ${f}\n`).join(""))}\n`);

  rmSync(`${dir}/b.txt`); // still tracked
  const r = key();
  assert.notEqual(r.status, 0);
  assert.equal(r.stdout, "", "no hash printed");
  assert.match(r.stderr, /b\.txt/);
});
