import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import "fake-indexeddb/auto";

import { effect } from "@preact/signals-core";

import type { ClashAnswer } from "#app/controllers/file-upload.ts";

import { moduleText } from "../scripts/make-sample.ts";
import { bytes, sleep, text } from "./helpers.ts";

// Node lacks both; state/saved.ts reads localStorage as it loads
const memory = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => void memory.set(k, v),
    removeItem: (k: string) => void memory.delete(k),
  },
});
const page = (search = "") => Object.assign(globalThis, { location: { search } });

const { S } = await import("./state-all.ts");
const { store } = await import("#app/controllers/store.ts");
const { afterRun, connectFiles, keep, own, refresh } = await import("#app/controllers/files.ts");
const D = await import("#app/controllers/documents.ts");
D.startDocuments();
const { openFile } = await import("#app/controllers/file-open.ts");
const Up = await import("#app/controllers/file-upload.ts");
const { answerClash, clashNow } = Up;
const sample = await import("#app/controllers/sample.ts");

const names = async () =>
  (await store.list())
    .filter((f) => !f.dir)
    .map((f) => f.path)
    .sort();

const kept = { persisted: async () => true, persist: async () => true } as never;
const notKept = { persisted: async () => false, persist: async () => false } as never;
const storageBanner = () => S.banners.value.some((b) => b.b === "storage");

connectFiles(store, kept);
store.blocked = false;

async function empty() {
  for (const f of await store.list()) if (!f.path.includes("/")) await store.remove(f.path);
  await refresh();
  memory.clear();
  for (const t of D.tabs.value) D.close(t.path);
  S.closeDialog();
  S.setLayout("desktop");
  for (const b of S.banners.value) S.dismiss(b);
}
beforeEach(async () => {
  await empty();
  page();
});

const ALL = ["analysis.do", "data/wages.dta", "helpers.do"];

test("the generated module is what scripts/make-sample.ts makes from web/sample/", () => {
  const file = fileURLToPath(new URL("../src/app/controllers/sample-files.ts", import.meta.url));
  assert.equal(readFileSync(file, "utf8"), moduleText(), "run `npm run sample`");
});

test("a first visit with an empty store writes the sample and opens analysis.do", async () => {
  assert.equal(await sample.seedSample(), true);
  assert.deepEqual(await names(), ALL);
  assert.equal(D.activeTab.value, "analysis.do");
  assert.equal(D.tabs.value.length, 1);
  assert.equal(text(await store.read("analysis.do")), text(sample.sampleFiles()[0].bytes));
  assert.equal(await sample.seedSample(), false, "only once: the mark is kept");
});

test("a first visit cut short: the next one writes the files that are missing", async () => {
  const { write } = store;
  const cutShort = async () => {
    let count = 0;
    store.write = async (...args) => {
      if (count++) throw new Error("the page is closed");
      return write.apply(store, args);
    };
    assert.equal(await sample.seedSample(), false);
    store.write = write;
  };

  await cutShort();
  assert.equal((await names()).length, 1);
  assert.equal(await sample.seedSample(), true);
  assert.deepEqual(await names(), ALL);

  await empty();
  await cutShort();
  await store.write("data", bytes("a visitor's file with a sample folder's name"));
  const before = await names();
  assert.equal(await sample.seedSample(), false);
  assert.deepEqual(await names(), before);

  await empty();
  await cutShort();
  await store.write("analysis.do", bytes("the visitor's own, of the sample's name"));
  assert.equal(await sample.seedSample(), false);
  assert.deepEqual(await names(), ["analysis.do"]);

  await empty();
  await store.write("analysis.do", bytes("the visitor's own, with no mark kept"));
  assert.equal(await sample.seedSample(), false);
  assert.deepEqual(await names(), ["analysis.do"]);
});

test("never over a visitor's own files, and a visitor who deleted everything is not given it again", async () => {
  await store.write("mine.do", bytes("display 1"));
  assert.equal(await sample.seedSample(), false);
  assert.deepEqual(await names(), ["mine.do"]);
  await store.remove("mine.do");
  assert.equal(await sample.seedSample(), false);
  assert.deepEqual(await names(), []);
});

test("with ?test in the URL it does nothing, unless ?sample is there too; outside a page it does nothing", async () => {
  page("?test");
  assert.equal(await sample.seedSample(), false);
  assert.deepEqual(await names(), []);
  page("?test&sample");
  assert.equal(await sample.seedSample(), true);
  await empty();
  Object.assign(globalThis, { location: undefined });
  assert.equal(await sample.seedSample(), false);
});

test("a blocked store (another tab has the files) is not written", async () => {
  store.blocked = true;
  try {
    assert.equal(await sample.seedSample(), false);
  } finally {
    store.blocked = false;
  }
  assert.deepEqual(await names(), []);
});

function answering(answers: ClashAnswer[]) {
  const seen: { dialog: unknown; words: unknown }[] = [];

  const stop = effect(() => {
    const d = S.dialog.value;
    if (d?.d !== "clash") return;
    seen.push({ dialog: d, words: clashNow()?.words });
    queueMicrotask(() => {
      S.closeDialog();
      answerClash(answers.shift() ?? "stop");
    });
  });
  return { seen, stop };
}

test("Restore the sample: missing files are written with no question, other files are left alone, analysis.do opens", async () => {
  await store.write("mine.do", bytes("display 1"));

  await sample.restoreSample();

  assert.equal(S.dialog.value, null);
  assert.deepEqual(await names(), [...ALL, "mine.do"].sort());
  assert.equal(S.toast.value, "Sample restored");
  assert.equal(text(await store.read("mine.do")), "display 1");
  assert.equal(D.activeTab.value, "analysis.do");

  for (const t of D.tabs.value) D.close(t.path);
  S.showToast("sentinel");

  await sample.restoreSample();

  assert.equal(S.toast.value, "The sample is already here", "nothing to write, nothing asked");
  assert.equal(D.activeTab.value, "analysis.do", "opened even when nothing was written");
});

test("Restore the sample asks about a file that differs, in the clash dialog with the sample's words; Keep mine writes nothing, Replace writes the sample's version; analysis.do opens either way", async () => {
  await sample.seedSample();
  await store.write("helpers.do", bytes("* mine"));
  await openFile("helpers.do");
  const mine = D.stateOf("helpers.do");

  const keepMine = answering([{ replace: false, isForRest: false }]);
  await sample.restoreSample();
  keepMine.stop();

  assert.deepEqual(keepMine.seen, [
    { dialog: { d: "clash", path: "helpers.do", index: 1, total: 1 }, words: Up.WORDS.sample },
  ]);
  assert.equal(text(await store.read("helpers.do")), "* mine", "kept");
  assert.equal(D.stateOf("helpers.do"), mine, "not reloaded");
  assert.equal(D.activeTab.value, "analysis.do", "the tab of analysis.do, which the visitor never changed");

  D.activate("helpers.do");
  const replace = answering([{ replace: true, isForRest: false }]);
  await sample.restoreSample();
  replace.stop();

  assert.equal(text(await store.read("helpers.do")), text(sample.sampleFiles()[1].bytes));
  assert.equal(D.textOf("helpers.do"), text(sample.sampleFiles()[1].bytes), "the open tab shows the restored text");
  assert.equal(S.toast.value, "Sample restored");
  assert.equal(D.activeTab.value, "analysis.do");
});

test("a seed whose write fails sets no mark, never rejects, and is tried again on a later visit to an empty store", async () => {
  const write = store.write;
  (store as { write: unknown }).write = async () => {
    throw new Error("quota");
  };

  try {
    assert.equal(await sample.seedSample(), false);
  } finally {
    (store as { write: unknown }).write = write;
  }
  assert.deepEqual(await names(), []);
  assert.equal(memory.get("dofile.sample"), "started", "not done: the sample is not there");

  assert.equal(await sample.seedSample(), true);
  assert.deepEqual(await names(), ALL);
  assert.equal(memory.get("dofile.sample"), "1");
});

test("a seed whose opening of analysis.do throws resolves (no unhandled rejection), with the files written", async () => {
  const detach = D.attachView({
    extensions: [],
    show(state) {
      if (state) throw new Error("no editor");
    },
    dispatch() {},
    scrollSnapshot: () => null,
  });

  try {
    assert.equal(await sample.seedSample(), false);
  } finally {
    detach();
  }

  assert.deepEqual(await names(), ALL);
});

test("Restore the sample asks about a sample file open with unsaved edits, even when its stored copy is the sample's; Replace shows the sample's text in the tab", async () => {
  await sample.seedSample();
  await openFile("analysis.do");
  D.update("analysis.do", { changes: { from: 0, insert: "* edited\n" } });

  const { seen, stop } = answering([{ replace: true, isForRest: false }]);
  await sample.restoreSample();
  stop();

  assert.deepEqual(
    seen.map((s) => s.dialog),
    [{ d: "clash", path: "analysis.do", index: 1, total: 1 }],
  );
  assert.equal(D.tabs.value[0].dirty, false, "the edits are dropped");

  const given = D.textOf("analysis.do")!;
  assert.equal(given, text(sample.sampleFiles()[0].bytes));
  assert.ok(!given.includes("\r") && !given.startsWith("\uFEFF"));
});

test("Restore the sample over an open tab whose file has \\r\\n and a BOM: the editor is given the sample's text", async () => {
  await sample.seedSample();
  await store.write("helpers.do", bytes("\uFEFF* mine\r\n"));
  await openFile("helpers.do");

  const { stop } = answering([{ replace: true, isForRest: false }]);
  await sample.restoreSample();
  stop();

  assert.equal(D.stateOf("helpers.do")!.doc.toString(), text(sample.sampleFiles()[1].bytes));
  assert.equal(D.textOf("helpers.do"), text(sample.sampleFiles()[1].bytes), "and Save writes the sample's form");
});

async function seededWithoutStorage() {
  connectFiles(store, notKept);
  own();
  await sleep(0);
  for (let i = 0; i < 100 && (await names()).length < ALL.length; i++) await sleep(5);
  await sleep(20); // the seed's open and the persisted() answer

  assert.deepEqual(await names(), ALL);
  assert.equal(S.persisted.value, false);
  assert.equal(storageBanner(), false, "the sample's writes bring no banner");
}

for (const [what, change] of [
  ["a Save (a write of the visitor's)", () => store.write("analysis.do", bytes("* mine\n"))],
  ["an upload of a new file", () => store.write("mine.do", bytes("display 1"))],
  ["a run that writes a file", () => afterRun([{ name: "out.csv", status: "created", bytes: 1 }])],
] as const) {
  test(`after the first visit's sample, ${what} brings the storage banner`, async () => {
    try {
      await seededWithoutStorage();
      await change();
      assert.equal(storageBanner(), true);
    } finally {
      connectFiles(store, kept);
      store.blocked = false;
    }
  });
}

test("a change of the visitor's made while the first visit's sample is being written brings the storage banner", async () => {
  try {
    connectFiles(store, notKept);
    await keep(notKept);
    own();

    await store.write("mine.do", bytes("display 1"));
    assert.equal(storageBanner(), true);
  } finally {
    await sleep(50);
    connectFiles(store, kept);
    store.blocked = false;
  }
});
