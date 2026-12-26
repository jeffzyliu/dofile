import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { sleep, text } from "./helpers.ts";
import {
  afterRun,
  banners,
  D,
  downloadAll,
  engine,
  heard,
  keep,
  later,
  load,
  S,
  setUp,
  store,
  tick,
  useWiring,
  writable,
} from "./wiring.ts";

useWiring();

test("a false persisted() reaches the `persisted` signal, and persist()'s answer follows it", async () => {
  const asked = later<boolean>();
  const storage = { persisted: async () => false, persist: () => asked };
  await keep(storage);
  assert.equal(S.persisted.value, false);

  storage.persisted = async () => true;
  asked.resolve(true);
  await sleep(5);
  assert.equal(S.persisted.value, true);
});

test("the storage banner: once per visit, when persisted() is false and the files change", async () => {
  setUp();
  store.blocked = false;
  writable(S.persisted).value = true;

  store.onChange!();
  assert.deepEqual(banners(), []);

  writable(S.persisted).value = false;
  store.onChange!();
  assert.deepEqual(banners(), [{ b: "storage" }]);

  S.dismiss({ b: "storage" });
  store.onChange!();
  await afterRun([{ name: "out.csv", status: "created", bytes: 1 }]);
  assert.deepEqual(banners(), [], "once per visit");

  setUp();
  await afterRun([{ name: "out.csv", status: "created", bytes: 1 }]);
  assert.deepEqual(banners(), [{ b: "storage" }], "a run's files count too");
});

test("a run that rewrites an open file: the editor follows it (ranOver); the banner when it keeps the tab's text: edits, or a version that is not text; nothing for the same text", async () => {
  setUp();
  store.blocked = false;
  const read = store.read;
  store.read = async (path) => (path === "bin.csv" ? new Uint8Array([0x9e, 0xff, 0x00]) : read(path));
  try {
    D.addText("t.csv", "old t.csv");
    D.addText("out.log", "old out.log");
    D.update("out.log", { changes: { from: 0, insert: "mine " } });
    D.addText("same.log", "old same.log");
    D.update("same.log", { changes: { from: 0, to: 12, insert: "new same.log" } });
    D.addText("bin.csv", "old bin.csv");
    D.addDta("d.dta");
    for (const p of ["t.csv", "out.log", "same.log", "d.dta", "other.csv"]) store.texts.set(p, `new ${p}`);

    await afterRun([
      { name: "t.csv", status: "modified", bytes: 9 },
      { name: "out.log", status: "modified", bytes: 9 },
      { name: "same.log", status: "modified", bytes: 9 },
      { name: "bin.csv", status: "modified", bytes: 3 },
      { name: "d.dta", status: "modified", bytes: 9 },
      { name: "other.csv", status: "created", bytes: 9 },
      { name: "gone.do", status: "removed", bytes: 0 },
    ]);

    assert.deepEqual(
      ["t.csv", "out.log", "same.log", "bin.csv"].map((p) => D.textOf(p)),
      ["new t.csv", "mine old out.log", "new same.log", "old bin.csv"],
    );
    assert.deepEqual(
      D.tabs.value.map((t) => [t.path, t.dirty]),
      [
        ["t.csv", false],
        ["out.log", true],
        ["same.log", false],
        ["bin.csv", true],
        ["d.dta", false],
      ],
    );
    assert.deepEqual([D.savedIsText("bin.csv"), D.savedIsText("t.csv")], [false, true]);
    assert.deepEqual(
      banners()
        .map((b) => b.path)
        .sort(),
      ["bin.csv", "out.log"],
      "a banner where the editor kept its text; none for the same text or a clean tab shown",
    );

    const t = D.stateOf("t.csv");
    store.texts.set("t.csv", "newer");
    store.read = async () => {
      throw new Error("the store failed");
    };
    await afterRun([{ name: "t.csv", status: "modified", bytes: 9 }]);
    assert.equal(D.stateOf("t.csv"), t);
  } finally {
    store.read = read;
  }
});

test("a take-over reads the open text tabs again: a clean one shows the other tab's text; edits are kept, unsaved, with the banner; a Save pressed before the read overwrites nothing; edits over an unchanged file and a deleted file's tab stay", async () => {
  await load();
  const edit = (path: string) => D.update(path, { changes: { from: 0, insert: "mine " } });
  for (const p of ["clean.do", "edited.do", "same.do", "gone.do"]) {
    store.texts.set(p, `old ${p}`);
    D.addText(p, `old ${p}`);
  }
  edit("edited.do");
  edit("same.do");
  const written: string[] = [];
  Object.assign(store, {
    async write(path: string, data: Uint8Array) {
      written.push(`${path}: ${text(data)}`);
      return { path, dir: false, size: data.length, mtime: 2 };
    },
  });

  const mayRead = later<void>();
  const read = store.read;
  store.read = async (path) => {
    await mayRead;
    return read(path);
  };

  engine.lost();
  for (const p of ["clean.do", "edited.do"]) store.texts.set(p, `new ${p}`);
  store.texts.delete("gone.do");
  engine.takeOver();
  await tick();
  assert.equal(store.blocked, false);

  const early = D.save("edited.do");
  mayRead.resolve();
  await sleep(5);

  assert.deepEqual(
    D.tabs.value.map((t) => [t.path, D.textOf(t.path), t.dirty]),
    [
      ["clean.do", "new clean.do", false],
      ["edited.do", "mine old edited.do", true],
      ["same.do", "mine old same.do", true],
      ["gone.do", "old gone.do", false],
    ],
  );
  assert.deepEqual(banners(), [{ b: "run-changed", path: "edited.do", by: "other-tab" }]);
  assert.equal(await early, false, "pressed before the visitor could know of the other tab's version");
  assert.deepEqual(written, []);

  assert.equal(await D.save("edited.do"), true, "with the banner shown, Save replaces it knowingly");
  assert.deepEqual(written, ["edited.do: mine old edited.do"]);
  assert.deepEqual(banners(), []);
});

test("a take-over whose store does not give an open file in time: the tab keeps its text and the console says why", async (t) => {
  await load();
  store.texts.set("a.do", "old");
  D.addText("a.do", "old");
  const { read } = store;
  let isAsked = false;
  store.read = () => {
    isAsked = true;
    return new Promise(() => {});
  };
  const warn = t.mock.method(console, "warn", () => {});
  const unhandled = t.mock.fn();
  process.on("unhandledRejection", unhandled);

  engine.lost();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    engine.takeOver();
    for (let i = 0; i < 50 && !isAsked; i++) await new Promise((resolve) => setImmediate(resolve));
    assert.ok(isAsked, "the open tab is read again");
    t.mock.timers.tick(31_000);
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  } finally {
    t.mock.timers.reset();
    store.read = read;
    process.off("unhandledRejection", unhandled);
  }

  assert.equal(unhandled.mock.callCount(), 0);
  assert.match(
    warn.mock.calls.map((c) => String(c.arguments[0])).join("\n"),
    /\[dofile\] follow a\.do: .*did not answer/,
  );
  assert.equal(D.textOf("a.do"), "old");
});

test("Download all with nothing to download (no files, or folders only) makes no zip, says nothing and resolves false", async () => {
  setUp();
  store.blocked = false;
  await heard();
  writable(S.announce).value = "";
  let zipCount = 0;
  store.zip = async () => {
    zipCount++;
    return new Blob([]);
  };

  assert.equal(await downloadAll(), false);

  store.list = async () => [{ path: "data", dir: true, size: 0, mtime: 1 }];
  await afterRun([]);
  assert.equal(S.hasFiles.value, false, "a folder is not a file");
  assert.equal(await downloadAll(), false);
  assert.equal(zipCount, 0, "no empty zip");
  assert.equal(await heard(), "", "nothing said");
  assert.deepEqual(banners(), [], "nothing shown");

  store.list = async () => [
    { path: "data", dir: true, size: 0, mtime: 1 },
    { path: "data/a.dta", dir: false, size: 1, mtime: 1 },
  ];
  await afterRun([]);
  assert.equal(S.hasFiles.value, true);
});

test("Download all: a store that cannot make the zip adds one banner (a second failure replaces it) and says so once; a download that works removes it", async () => {
  setUp({ files: ["a.do"] });
  await heard();
  writable(S.toast).value = null;
  const warn = mock.method(console, "warn", () => {});
  store.zip = async () => {
    throw new Error("the database is closed");
  };

  const doc = globalThis.document;
  try {
    assert.equal(await downloadAll(), false);
    assert.deepEqual(banners(), [{ b: "download-failed" }]);
    assert.equal(S.toast.value, null, "no toast: the failure offers Try again, so it is a banner (SPEC 3.10)");
    assert.equal(await heard(), "Your files couldn't be downloaded");
    assert.match(String(warn.mock.calls[0].arguments[0]), /the database is closed/);

    assert.equal(await downloadAll(), false);
    assert.deepEqual(banners(), [{ b: "download-failed" }], "replaced, not stacked");

    let clickCount = 0;
    globalThis.document = {
      createElement: () => ({
        click: () => {
          clickCount++;
        },
        remove() {},
      }),
      body: { append() {} },
    } as unknown as Document;
    store.zip = async () => new File(["zip"], "dofile.zip");

    assert.equal(await downloadAll(), true);
    assert.equal(clickCount, 1);
    assert.deepEqual(banners(), []);
  } finally {
    globalThis.document = doc;
    warn.mock.restore();
  }
});
