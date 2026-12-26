// The e2e hook's `state` has every name the specs read or call: a name a spec uses that no state module exports fails
// here (the type check sees it only through a spec that compiles).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "./wiring.ts";

const { hookState } = await import("#app/dev/hook-state.ts");
const state = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "app", "state");
const controllers = join(state, "..", "controllers");
const e2e = join(dirname(fileURLToPath(import.meta.url)), "..", "e2e");

// Two specs name a local engine state `state` and read its `s` and `message`.
const NOT_THE_HOOK = new Set(["s", "message"]);

test("hookState() has every name the e2e specs use as state.<name>", () => {
  const used = new Set<string>();
  for (const f of readdirSync(e2e).filter((n) => n.endsWith(".ts"))) {
    for (const m of readFileSync(join(e2e, f), "utf8").matchAll(/\bstate\.([A-Za-z]+)/g)) {
      if (!NOT_THE_HOOK.has(m[1]!)) used.add(m[1]!);
    }
  }

  assert.ok(used.size > 20, "the scan found the specs' names");
  const has = Object.keys(hookState());
  assert.deepEqual(
    [...used].filter((n) => !has.includes(n)),
    [],
  );
});

test("hookState() has every signal a state module exports, so resetState() resets it", async () => {
  const S: Record<string, unknown> = hookState();
  const missing: string[] = [];

  // each exported name's module: the join keeps one of two with a name
  const from = new Map<string, string>();
  let found = 0;

  for (const f of readdirSync(state)) {
    const exported: Record<string, unknown> = await import(`#app/state/${f}`);
    for (const [name, value] of Object.entries(exported)) {
      assert.equal(from.get(name), undefined, `${f} exports ${name}, as another state module does`);
      from.set(name, f);
      if (value === null || typeof value !== "object" || !("peek" in value)) continue;
      found++;
      if (S[name] !== value) missing.push(`${f}: ${name}`);
    }
  }

  assert.ok(found > 40, "the scan found the state modules' signals");
  assert.deepEqual(missing, []);
});

// read from the source: a controller that imports app/env.ts does not load in Node
test("hookState() has every writable signal a controller exports", () => {
  const has = Object.keys(hookState());
  const found: string[] = [];

  for (const f of readdirSync(controllers).filter((n) => n.endsWith(".ts"))) {
    const text = readFileSync(join(controllers, f), "utf8");
    const listed = [...text.matchAll(/^export \{([^}]*)\};/gm)].flatMap((m) => m[1]!.split(",").map((n) => n.trim()));
    for (const [, exported, name] of text.matchAll(/^(export )?const (\w+)\b.*?=\s*signal\b/gm))
      if (exported || listed.includes(name!)) found.push(name!);
  }

  assert.ok(found.length > 5, "the scan found the controllers' signals");
  assert.deepEqual(
    found.filter((n) => !has.includes(n)),
    [],
  );
});
