// A restore that links a library wrong fails at the first native call, which can end the whole process, so this test
// has a file of its own. Skipped without a built snapshot.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

import { bootFromSnapshot, defaultDir, NATIVE_CHECKS } from "../scripts/snapshot-node.ts";

test("native-library calls work in an engine restored from the snapshot", {
  timeout: 120_000,
  skip: !existsSync(`${defaultDir}/manifest.json`) && "no snapshot: npm run snapshot",
}, async (t) => {
  const { py } = await bootFromSnapshot();
  for (const [label, expr, want] of NATIVE_CHECKS) {
    await t.test(label, () => {
      const got = py.runPython(expr);
      if (want !== null) assert.ok(Math.abs(got - want) <= 1e-6 * Math.max(1, Math.abs(want)), `${got} is not ${want}`);
    });
  }
});
