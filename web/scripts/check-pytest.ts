// Each file's outcomes go to DIR/<file>.json, for tools/compare-pytest.ts.
//   node scripts/check-pytest.ts [--paths a.py,b.py] [--shards 4] [--timeout 900] [--out DIR] [--no-shim] [--ios]
// The CPython side, for one file:
//   uv run python web/scripts/pytest_report.py OUT.json FILE -q -p no:cacheprovider

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadPyodide } from "pyodide";

import type { SnapshotPy } from "#engine/snapshot.ts";

import { installEngine } from "./install-engine.ts";
import { arg, hasFlag } from "./lib/args.ts";
import { repo } from "./lib/paths.ts";
import { runChild, runShards } from "./lib/shards.ts";

const out = resolve(arg("--out", `${repo}/.claude/scratch/pytest-wasm`));
// Left out: files whose tests start subprocesses or need the `mcp` package or the repo's src/ tree, and what web/test covers.
const REPO_TESTS = ["tests/test_engine.py", "tests/test_engine_web.py"];
const EXPECTED_FAILURES = [
  // alone in its process, it meets a circular import in the vendored engine (in CPython too)
  "tests_opendta/tests/test_graphics.py",
  // the others start a process, which Pyodide cannot do
  "tests_opendta/tests/test_datamgmt.py::test_shell_runs_a_command",
  "tests/test_engine_web.py::test_a_matplotlib_that_cannot_load_does_not_fail_the_run",
  "tests/test_engine_web.py::test_the_new_calls_under_the_sandbox",
];

if (hasFlag("--child")) {
  const file = arg("--child", "");

  // for an iPhone's navigator.userAgent, Pyodide's loader makes no WebAssembly trampoline function
  if (hasFlag("--ios")) {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)",
        platform: "iPhone",
        maxTouchPoints: 5,
      },
    });
  }

  const py = (await loadPyodide({ stdout: (s) => console.log(s), stderr: (s) => console.log(s) })) as SnapshotPy;
  await py.loadPackage(["pytest", "numpy", "scipy", "matplotlib"], { messageCallback: () => {} });
  await installEngine(py);

  for (const d of ["tests_opendta", "tests"]) {
    py.FS.mkdirTree(`/repo/${d}`);
    py.FS.mount(py.FS.filesystems.NODEFS, { root: `${repo}/${d}` }, `/repo/${d}`);
  }

  py.FS.mkdirTree("/work");
  py.FS.writeFile("/tmp/pytest_report.py", readFileSync(`${repo}/web/scripts/pytest_report.py`));
  if (!hasFlag("--no-shim")) py.runPython("from dofile import linalgshim; linalgshim.install()");

  py.globals.set("FILE", file);
  py.globals.set("OUT", "/tmp/result.json");
  py.runPython(`
import os, sys
os.chdir("/work"); sys.path.insert(0, "/tmp")
import pytest_report
pytest_report.run(OUT, ["/repo/" + FILE, "-q", "-p", "no:cacheprovider", "--rootdir=/repo", "-o", "addopts="])`);

  mkdirSync(out, { recursive: true });

  // the table is one entry shorter without the trampoline: proof of which mode ran
  const result = {
    ...JSON.parse(py.FS.readFile("/tmp/result.json", { encoding: "utf8" })),
    wasmTableLength: (py._module as typeof py._module & { wasmTable: WebAssembly.Table }).wasmTable.length,
    ios: hasFlag("--ios"),
  };
  writeFileSync(`${out}/${basename(file)}.json`, JSON.stringify(result));
  process.exit(0);
}

const shards = Number(arg("--shards", 4));
const timeoutS = Number(arg("--timeout", 900));
const files = arg("--paths", null)?.split(",") ?? [
  ...readdirSync(`${repo}/tests_opendta/tests`)
    .filter((f) => /^test_.*\.py$/.test(f))
    .sort()
    .map((f) => `tests_opendta/tests/${f}`),
  ...REPO_TESTS,
];

for (const f of files)
  if (!existsSync(`${repo}/${f}`)) {
    console.error(`no such file: ${f}`);
    process.exit(2);
  }

mkdirSync(out, { recursive: true });
const t0 = performance.now();
const timeouts: string[] = [];
const crashed: string[] = [];
const outcomeCounts: Record<string, number> = {};
const unexpected: string[] = [];

function readOutcomes(file: string) {
  const report = JSON.parse(readFileSync(`${out}/${basename(file)}.json`, "utf8")) as {
    tests: Record<string, { outcome: string; why: string }>;
  };

  for (const [id, { outcome, why }] of Object.entries(report.tests)) {
    outcomeCounts[outcome] = (outcomeCounts[outcome] ?? 0) + 1;
    if (outcome !== "failed") continue;
    const isExpected = EXPECTED_FAILURES.includes(id);
    if (!isExpected) unexpected.push(id);
    console.log(`  failed${isExpected ? " as expected" : ""}: ${id}: ${why.replace(/\s+/g, " ").slice(0, 220)}`);
  }

  for (const id of EXPECTED_FAILURES.filter((id) => id.split("::")[0] === file)) {
    const outcome = report.tests[id]?.outcome ?? "not run";
    if (outcome === "failed") continue;
    unexpected.push(id);
    console.log(`  expected to fail, but ${outcome}: ${id}`);
  }
}

const runOne = async (file: string) => {
  const started = performance.now();

  // a result left by an earlier run would hide a crash
  rmSync(`${out}/${basename(file)}.json`, { force: true });

  const { code, timedOut } = await runChild(
    fileURLToPath(import.meta.url),
    [
      "--child",
      file,
      "--out",
      out,
      ...(hasFlag("--no-shim") ? ["--no-shim"] : []),
      ...(hasFlag("--ios") ? ["--ios"] : []),
    ],
    { limitS: timeoutS },
  );

  if (timedOut) timeouts.push(file);
  const s = ((performance.now() - started) / 1000).toFixed(0);
  const hasResult = existsSync(`${out}/${basename(file)}.json`);
  if (!timedOut && !hasResult) crashed.push(file);
  console.log(`${timedOut ? "TIMEOUT" : code === 0 ? "done   " : `exit ${code}`} ${file} (${s} s)`);
  if (hasResult) readOutcomes(file);
};

await runShards(files, shards, runOne);
console.log(
  `\n${((performance.now() - t0) / 1000).toFixed(0)} s: ${files.length} files, ${timeouts.length} timed out, ${crashed.length} without a result`,
);
console.log(
  `tests: ${Object.entries(outcomeCounts)
    .map(([outcome, count]) => `${count} ${outcome}`)
    .join(", ")}`,
);
if (unexpected.length) console.log(`  not as expected: ${unexpected.join(", ")}`);
if (timeouts.length) console.log(`  timed out: ${timeouts.join(", ")}`);
if (crashed.length) console.log(`  no result: ${crashed.join(", ")}`);
process.exit(timeouts.length || crashed.length || unexpected.length ? 1 : 0);
