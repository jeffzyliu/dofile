import assert from "node:assert/strict";
import { test } from "node:test";

import { ENGINE_STATE_NAMES, sleep } from "./helpers.ts";
import {
  begin,
  client,
  engine,
  expectDrops,
  FILE,
  failure,
  load,
  lock,
  readyEngine,
  result,
  runCode,
  runCommand,
  S,
  startEngine,
  state,
  tick,
  useWiring,
  writable,
} from "./wiring.ts";

useWiring();

test("pasted lines: a line cut because another tab took the engine stops the rest; after a take-over and a later run, no leftover line runs", async () => {
  const { runOne } = await import("#app/views/log/paste-run.ts");
  const { runInTurn, inTurnWords } = await import("#app/views/log/paste.ts");
  await readyEngine();

  let ended: unknown = "not yet";
  const pasted = runInTurn(["display 1", "erase results.csv"], runOne).then((r) => {
    ended = r;
    return r;
  });
  state("running");
  assert.equal(client.latestRun.args.code, "display 1");

  engine.lost();
  state("other-tab-idle");
  await sleep(20);

  engine.takeOver();
  await tick();
  await begin();
  client.worker.reply({ type: "started" });
  state("ready");

  const next = runCommand("display 2");
  assert.equal(next.how, "started");
  client.latestRun.done.resolve(result());
  await next.done;
  await sleep(20);

  const sent = client.workers.flatMap((w) => w.runs.map((r) => r.args.code));
  assert.deepEqual(sent, ["display 1", "display 2"], "the leftover pasted line is never sent");
  assert.deepEqual(ended, { total: 2, ran: 1, stop: { line: 1, why: "taken" } });
  assert.equal(
    inTurnWords(await pasted),
    "1 of 2 pasted lines not run: another tab took over the engine during line 1",
  );
});

test("pasted lines: a Break stops the rest when the line it was pressed in ends well before it can stop", async () => {
  const { runOne } = await import("#app/views/log/paste-run.ts");
  const { runInTurn, inTurnWords } = await import("#app/views/log/paste.ts");
  await readyEngine();

  let words: string | null = "not yet";
  void runInTurn(["sort k", "generate y = 2", "drop _all"], runOne).then((r) => {
    words = inTurnWords(r);
  });
  engine.breakRun();
  state("breaking");
  client.latestRun.done.resolve(result());
  await sleep(20);

  assert.deepEqual(
    client.worker.runs.map((r) => r.args.code),
    ["sort k"],
  );
  assert.equal(words, "2 of 3 pasted lines not run: Break was pressed during line 1");
});

test("a paste is decided before anything changes (pastePlan): with no engine an ordinary paste (no line runs, no prompt, the machine hears nothing); with an engine that is not ready, refused whole with the toast's words; ready, the lines run; no line is put back into an off field", async () => {
  const { pastePlan, putBack, runOne } = await import("#app/views/log/paste-run.ts");

  const linesToRun = (before: string, pasted: string, after: string) => {
    const plan = pastePlan(before, pasted, after);
    return plan.do === "run" ? plan.lines : plan.do === "refused" ? plan.words : null;
  };

  const REFUSED = "3 of 3 pasted lines not run: the engine can't take a command now";
  const { runInTurn } = await import("#app/views/log/paste.ts");
  const TEXT = "use wages\nsummarize\nregress y x";

  await load();
  engine.decline();
  writable(S.history).value = [];
  assert.equal(linesToRun("", TEXT, ""), null, "declined: an ordinary paste");
  assert.equal(S.dialog.value, null, "no prompt");
  assert.deepEqual(S.engine.value, { s: "declined" });
  startEngine();
  assert.equal(linesToRun("", TEXT, ""), null, "asking: an ordinary paste");
  engine.start();

  assert.deepEqual(pastePlan("", TEXT, ""), { do: "refused", words: REFUSED }, "downloading");
  assert.deepEqual(pastePlan("typed ", "one line\n", " after"), { do: "ordinary" });
  await begin();
  assert.equal(linesToRun("", TEXT, ""), REFUSED, "starting-worker");
  client.worker.reply({ type: "started" });
  await sleep(20);
  state("ready");
  assert.equal(client.worker.runs.length, 0, "nothing ran once the engine was ready");
  assert.deepEqual(S.history.value, [], "no line is in history");
  assert.deepEqual(engine.drops(), [], "the paste reached no machine");
  assert.deepEqual(linesToRun("display ", "1\ndisplay 2", ""), ["display 1", "display 2"], "ready: the lines run");
  assert.equal(linesToRun("", "one line\n", ""), null, "no line break inside: an ordinary paste, as before");

  const first = runCommand("regress y x");
  assert.equal(
    linesToRun("gen x = ", "1\nlist", " in 1/5"),
    "2 of 2 pasted lines not run: the engine can't take a command now",
  );
  assert.equal(client.worker.runs.length, 1, "the refused paste sent nothing");

  const r = await runInTurn(["a", "b"], runOne);
  assert.deepEqual(r, { total: 2, ran: 0, stop: { line: 1, why: "refused" } });
  assert.equal(putBack(["a", "b"], r, ""), "a");
  assert.equal(putBack(["a", "b"], r, "typed since"), null);
  client.latestRun.done.resolve(result());
  await first.done;
  expectDrops([{ type: "run", row: "running", why: "not-valid" }]);

  await load();
  engine.start();
  client.dl.done.reject(failure("offline", { kind: "failed", reason: "download" }));
  await tick();
  state("failed");

  assert.equal(putBack(["a", "b"], r, ""), null, "not into a disabled field");
  assert.equal(linesToRun("", TEXT, ""), null, "failed: an ordinary paste");
});

test("Start engine: what each engine state offers (start.ts startOffer), every state named; the words of the off controls and the hint", async () => {
  const { startOffer, startFirst, startHint } = await import("#app/controllers/start.ts");
  const run = { kind: "file", fresh_locals: true } as const;
  const stage = { stage: "download", t0: 0, done: {} } as const;
  const failed = (reason: "no-wasm" | "download" | "memory" | "updated" | "unknown") =>
    ({ s: "failed", reason, detail: "d", message: "m" }) as const;

  const table: [Parameters<typeof startOffer>[0], ReturnType<typeof startOffer>][] = [
    [{ s: "checking-lock" }, null],
    [{ s: "checking-cache" }, null],
    [{ s: "downloading", received: 0, total: 1, t0: 0 }, null],
    [{ s: "starting-list", ...stage }, null],
    [{ s: "starting-worker", ...stage }, null],
    [{ s: "ready" }, null],
    [{ s: "running", run, t0: 0 }, null],
    [{ s: "breaking", run, t0: 0, resetAt: 1 }, null],
    [{ s: "waiting", run, t0: 0 }, null],
    [{ s: "none" }, "prompt"],
    [{ s: "asking" }, "prompt"],
    [{ s: "declined" }, "prompt"],
    [failed("download"), "retry"],
    [failed("memory"), "retry"],
    [failed("unknown"), "retry"],
    [failed("updated"), "off"],
    [failed("no-wasm"), "off"],
    [{ s: "failed-twice", reason: "unknown", detail: "d", message: "m" }, "off"],
    [{ s: "other-tab-idle" }, "take-over"],
    [{ s: "other-tab-taking" }, "off"],
  ];

  for (const [st, offer] of table)
    assert.equal(startOffer(st), offer, `${st.s}${"reason" in st ? ` (${st.reason})` : ""}`);
  const names = new Set(table.map(([st]) => st.s));
  assert.deepEqual([...names].sort(), [...ENGINE_STATE_NAMES].sort(), "every state of the machine is in the table");

  for (const offer of ["prompt", "retry", "take-over"] as const) {
    assert.equal(startFirst(offer, "see help regress"), "Start the engine to see help regress");
    assert.equal(startFirst(offer, "load wages.dta"), "Start the engine to load wages.dta");
  }
  assert.equal(startFirst("off", "see help regress"), "The engine isn't running: can't see help regress");
  assert.equal(startFirst("off", "load wages.dta"), "The engine isn't running: can't load wages.dta");
  assert.equal(startFirst("off", "import survey.csv"), "The engine isn't running: can't import survey.csv");

  assert.equal(startHint("prompt"), "Start the engine to run code");
  assert.equal(startHint("retry"), "Start the engine to run code");
  assert.equal(startHint("take-over"), "Start the engine to run code");
  assert.equal(startHint("off"), "The engine isn't running");
});

test("Start engine pressed (startEngine, the buttons' and Ctrl/Cmd+Enter's one action) in each state: the prompt, a new try, the take-over dialog, or nothing; it never runs, and where it is off or there is an engine the machine hears nothing", async () => {
  await load({ manual: true });
  state("none");
  assert.equal(startEngine(), "prompt");
  assert.deepEqual([S.engine.value, S.dialog.value], [{ s: "asking" }, { d: "download" }]);

  S.closeDialog();
  assert.equal(startEngine(), "prompt");
  assert.deepEqual([S.engine.value, S.dialog.value], [{ s: "asking" }, { d: "download" }]);

  engine.decline();
  assert.equal(startEngine(), "prompt");
  assert.deepEqual([S.engine.value, S.dialog.value], [{ s: "asking" }, { d: "download" }]);
  assert.equal(client.downloads.length, 0, "the prompt starts nothing: the visitor answers it");

  engine.start();
  assert.equal(startEngine(), null);
  state("downloading");
  await begin();
  assert.equal(startEngine(), null);
  client.worker.reply({ type: "started" });
  state("ready");
  assert.equal(startEngine(), null);
  assert.equal(client.worker.runs.length, 0, "nothing ran");

  const ran = runCode("display 1", FILE);
  assert.equal(startEngine(), null);
  state("running");
  client.latestRun.done.resolve(result());
  await ran;
  assert.deepEqual(engine.drops(), [], "no event reached the machine where the press does nothing");

  await load();
  engine.start();
  client.dl.done.reject(failure("offline", { kind: "failed", reason: "download" }));
  await tick();
  assert.equal(S.engine.value.s === "failed" && S.engine.value.reason, "download");
  assert.equal(startEngine(), "retry");
  state("downloading");
  assert.equal(client.downloads.length, 2);

  await load();
  engine.start();
  client.dl.done.reject(failure("dofile was updated: reload the page", { kind: "updated" }));
  await tick();
  assert.equal(S.engine.value.s === "failed" && S.engine.value.reason, "updated");
  assert.equal(startEngine(), "off");
  state("failed");
  assert.equal(client.downloads.length, 1, "no new try");
  assert.deepEqual(engine.drops(), []);

  await load({ free: false, cached: true });
  state("other-tab-idle");
  S.closeDialog();
  assert.equal(startEngine(), "take-over");
  assert.deepEqual([S.engine.value, S.dialog.value], [{ s: "other-tab-idle" }, { d: "other-tab" }]);
  assert.equal(lock.asked.filter((o) => o.steal).length, 0, "the press took no lock");
  assert.deepEqual([client.downloads.length, client.workers.length], [0, 0], "and started nothing");

  engine.takeOver();
  state("other-tab-taking");
  assert.equal(startEngine(), "off", "the take-over is in progress");
  await tick();
  assert.equal(lock.asked.filter((o) => o.steal).length, 1);
  state("downloading");
  assert.deepEqual(engine.drops(), []);
});
