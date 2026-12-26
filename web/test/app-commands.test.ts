import assert from "node:assert/strict";
import { test } from "node:test";

import { client, D, expectDrops, readyEngine, result, S, state, tick, useWiring } from "./wiring.ts";

const { editorAsked, goToLine, runByKey, runFile, runSelection } = await import("#app/controllers/editor-commands.ts");

useWiring();

const TEXT = "display 1\ndisplay 2\ndisplay 3\n";
const toast = () => S.toast.value;

function open(path: string, text = TEXT) {
  D.addText(path, text);
  D.activate(path);
}
const select = (path: string, from: number, to: number) => D.update(path, { selection: { anchor: from, head: to } });

test("Run sends the active tab's whole text with fresh locals, its unsaved edits too", async () => {
  await readyEngine();
  open("a.do");
  D.update("a.do", { changes: { from: 0, insert: "* new\n" } });
  runFile();

  const { run } = state("running");
  assert.deepEqual(run, { kind: "file", path: "a.do", fresh_locals: true });
  assert.equal(client.latestRun.args.code, `* new\n${TEXT}`);
});

test("Run of a named file runs that tab, not the active one; a file that is not open is a toast", async () => {
  await readyEngine();
  open("a.do");
  open("b.do", "display 9\n");
  runFile("gone.do");
  assert.equal(toast(), "No file is open to run");
  assert.equal(client.worker.runs.length, 0);

  runFile("a.do");
  assert.equal(client.latestRun.args.code, TEXT);
});

test("Run selection sends the whole lines of the selection and keeps the locals; with none it does nothing", async () => {
  await readyEngine();
  open("a.do");
  runSelection();
  assert.equal(client.worker.runs.length, 0);
  assert.equal(toast(), null);

  select("a.do", 13, 22);
  runSelection();
  assert.deepEqual(state("running").run, { kind: "selection", path: "a.do", lines: [2, 3], fresh_locals: false });
  assert.equal(client.latestRun.args.code, "display 2\ndisplay 3");
});

test("Ctrl/Cmd+Enter runs the selection if there is one, else the file; during a run it says why not", async () => {
  await readyEngine();
  open("a.do");
  runByKey();
  assert.equal(state("running").run.kind, "file");

  runByKey();
  assert.equal(client.worker.runs.length, 1);
  assert.equal(toast(), "Run is not available until the current run ends");

  client.latestRun.done.resolve(result());
  await tick();
  select("a.do", 0, 4);
  runByKey();
  assert.equal(state("running").run.kind, "selection");
  expectDrops([{ row: "running", type: "run", why: "not-valid" }]);
});

test("Ctrl/Cmd+Enter on a file that cannot run, or with none open, is a toast", async () => {
  await readyEngine();
  runByKey();
  assert.equal(toast(), "No file is open to run");

  open("notes.txt");
  runByKey();
  assert.equal(toast(), "Only .do and .ado files can run");
  assert.equal(client.worker.runs.length, 0);
});

test("Go to line asks the editor for a line of the active tab; with no tab it asks nothing", async () => {
  await goToLine(2);
  assert.equal(editorAsked.value, null);

  open("a.do");
  await goToLine(2);
  assert.deepEqual(editorAsked.value, { path: "a.do", line: 2 });
});
