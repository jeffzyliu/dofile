import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { beforeEach, test } from "node:test";
import "fake-indexeddb/auto";
import { effect } from "@preact/signals-core";

import type { ClashAnswer } from "#app/controllers/file-upload.ts";

import { bytes, emptyStore, sleep, text, until } from "./helpers.ts";

const { S } = await import("./state-all.ts");
const { store } = await import("#app/controllers/store.ts");
const { connectFiles, refresh, afterRun, reloadFromStore } = await import("#app/controllers/files.ts");
const D = await import("#app/controllers/documents.ts");
D.startDocuments();
const { openFile } = await import("#app/controllers/file-open.ts");
const Ops = await import("#app/controllers/file-ops.ts");
const Up = await import("#app/controllers/file-upload.ts");
const { fileTurn } = await import("#app/controllers/file-turns.ts");

const stored = async (path: string) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(await store.read(path));
const has = async (path: string) => (await store.list()).some((f) => f.path === path);
const edit = (path: string, insert = "edited ") => D.update(path, { changes: { from: 0, insert } });
const tab = (path: string) => D.tabs.value.find((t) => t.path === path);

connectFiles(store, { persisted: async () => true, persist: async () => true } as never);
store.blocked = false;

beforeEach(async () => {
  await emptyStore(store);
  await refresh();
  for (const t of D.tabs.value) D.close(t.path);
  for (const b of S.banners.value) S.dismiss(b);
  S.closeDialog();
});

async function openWithText(path: string, content: string) {
  await store.write(path, bytes(content));
  await refresh();
  await openFile(path);
}

async function hold() {
  const { read } = store;
  let open = () => {};
  const held = new Promise<Uint8Array<ArrayBuffer>>((resolve) => {
    open = () => resolve(new Uint8Array(0));
  });

  let started = () => {};
  const asked = new Promise<void>((resolve) => {
    started = resolve;
  });

  store.read = (path) => {
    if (path !== "held") return read.call(store, path);
    started();
    return held;
  };

  void fileTurn(function* (io) {
    yield* io.read("held");
  });
  await asked;
  return () => {
    store.read = read;
    open();
  };
}

async function awaitClash() {
  await until(() => S.dialog.value?.d === "clash", "the clash dialog", { tries: 200 });
}

function answerClashes(a: ClashAnswer) {
  return effect(() => {
    if (S.dialog.value?.d !== "clash") return;
    queueMicrotask(() => {
      S.closeDialog();
      Up.answerClash(a);
    });
  });
}

test("Save writes the tab's text in the file's form and clears the dot and the banners; a keystroke typed while it waits is not saved and keeps the dot", async () => {
  await openWithText("win.csv", "\uFEFFa\r\nb\r\n");
  edit("win.csv", "x");
  S.addBanner({ b: "run-changed", path: "win.csv" });
  const open = await hold();

  const saved = D.save();
  edit("win.csv", "y");
  open();

  assert.equal(await saved, true);
  assert.equal(await stored("win.csv"), "\uFEFFxa\r\nb\r\n", "the text when pressed, BOM and CRLF kept");
  assert.equal(tab("win.csv")?.dirty, true, "the later keystroke is unsaved");
  assert.deepEqual(S.banners.value, []);

  edit("win.csv", "");
  D.update("win.csv", { changes: { from: 0, to: 1, insert: "" } });
  assert.equal(tab("win.csv")?.dirty, false, "the saved text is what Save wrote");
});

// The rename's turn has ended at its time limit; land() lets the store do it. A later rename waits for it, as in IndexedDB.
async function renameTooLong(t: TestContext, from: string, to: string) {
  const { rename } = store;
  let land = () => {};
  const landing = new Promise<void>((resolve) => {
    land = resolve;
  });
  let landed: Promise<void> | null = null;
  store.rename = (...args) => {
    landed = (landed ?? landing).then(() => rename.apply(store, args));
    return landed;
  };
  t.after(() => {
    store.rename = rename;
  });

  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const refused = assert.rejects(Ops.renameEntry(from, to), { name: "TurnTimeout" });
    for (let i = 0; i < 50 && !landed; i++) await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(31_000);
    await refused;
  } finally {
    t.mock.timers.reset();
  }
  return land;
}
const changedBanner = (path: string) =>
  until(() => S.banners.value.some((b) => b.b === "run-changed" && b.path === path), "the banner", { tries: 400 });

async function openOnGone(from: string, to: string) {
  await openWithText(from, "theirs");
  await openWithText(to, "old");
  await store.remove(to);
  await refresh();
}

for (const when of ["before", "after"] as const)
  test(`a rename that lands after its time limit, onto an open tab whose file is gone: a Save pressed ${when} it lands does not write over the renamed file`, async (t) => {
    await openOnGone("a.do", "b.do");
    const land = await renameTooLong(t, "a.do", "b.do");

    edit("b.do", "mine ");
    land();
    if (when === "before") assert.equal(await D.save("b.do"), false);
    await changedBanner("b.do");
    assert.equal(await stored("b.do"), "theirs");
    assert.equal(D.textOf("b.do"), "mine old");

    assert.equal(await D.save("b.do"), true, "with the banner shown, Save replaces it knowingly");
    assert.equal(await stored("b.do"), "mine old");
    assert.deepEqual(S.banners.value, []);
  });

test("a rename that lands late, and then cannot be read: the banner still comes, and Save works again", async (t) => {
  await openOnGone("a.do", "b.do");
  const land = await renameTooLong(t, "a.do", "b.do");
  const { read } = store;
  store.read = async () => {
    throw new Error("the store failed");
  };
  try {
    edit("b.do", "mine ");
    land();
    await changedBanner("b.do");
  } finally {
    store.read = read;
  }

  assert.equal(await D.save("b.do"), true);
  assert.equal(await stored("b.do"), "mine old");
});

test("two quick Saves while a rename may still land: the newer text is the one saved", async (t) => {
  await openOnGone("a.do", "b.do");
  await renameTooLong(t, "a.do", "b.do");

  edit("b.do", "1 ");
  const first = D.save("b.do");
  edit("b.do", "2 ");
  assert.deepEqual(await Promise.all([first, D.save("b.do")]), [true, true]);
  assert.equal(await stored("b.do"), "2 1 old");
  assert.equal(tab("b.do")?.dirty, false);
  assert.deepEqual(S.banners.value, []);
});

test("a rename that lands late in a folder being renamed: the tab, under its new path, has the banner and is not saved over the file", async (t) => {
  await openOnGone("data/a.do", "data/b.do");
  const land = await renameTooLong(t, "data/a.do", "data/b.do");

  edit("data/b.do", "mine ");
  const folder = Ops.renameEntry("data", "input");
  await sleep(5);
  land();
  await folder;
  await changedBanner("input/b.do");
  assert.equal(await stored("input/b.do"), "theirs");
  assert.equal(D.textOf("input/b.do"), "mine old");
  assert.equal(await D.save("input/b.do"), true);
  assert.equal(await stored("input/b.do"), "mine old");
});

test("Save: no tab, or a .dta tab, saves nothing; a store that refuses gives the save-failed banner, which a Save that works removes, and no other tab's", async () => {
  assert.equal(await D.save("none.do"), false);
  D.addDta("w.dta");
  assert.equal(await D.save("w.dta"), false);

  await openWithText("a.do", "1");
  edit("a.do");

  const write = store.write;
  store.write = async () => {
    throw new Error("the disk is full");
  };

  try {
    assert.equal(await D.save("a.do"), false);
  } finally {
    store.write = write;
  }

  assert.deepEqual(
    S.banners.value.map((b) => [b.b, "path" in b ? b.path : null]),
    [["save-failed", "a.do"]],
  );
  assert.equal(tab("a.do")?.dirty, true);

  const others = { b: "save-failed", path: "b.do", message: "its own" } as const;
  S.addBanner(others);
  assert.equal(await D.save("a.do"), true);
  assert.deepEqual(S.banners.value, [others]);
});

test("Save against rename: a rename pressed before it is honoured, the text written under the new name", async () => {
  await openWithText("a.do", "1");
  edit("a.do");
  const open = await hold();

  const { write } = store;
  const written: string[] = [];
  store.write = (path, data) => {
    written.push(path);
    return write.call(store, path, data);
  };

  const renamed = Ops.renameEntry("a.do", "b.do");
  const saved = D.save("a.do");
  open();
  try {
    await renamed;
    assert.equal(await saved, true);
  } finally {
    store.write = write;
  }

  assert.deepEqual(written, ["b.do"], "the Save waited for the rename and wrote under the new name");
  assert.equal(await has("a.do"), false);
  assert.equal(await stored("b.do"), "edited 1");
  assert.deepEqual(D.tabs.value, [{ path: "b.do", kind: "text", dirty: false }]);
});

function heldWrites(refused?: Error) {
  const { write } = store;
  let answer = () => {};
  const held = new Promise<void>((resolve, reject) => {
    answer = () => (refused ? reject(refused) : resolve());
  });
  held.catch(() => {});
  let count = 0;

  store.write = (path, data) => {
    count++;
    const written = refused ? null : write.call(store, path, data);
    return held.then(() => written!);
  };

  return {
    answer,
    issued: () => count > 0,
    restore: () => {
      store.write = write;
    },
  };
}

test("Save against rename: a rename goes through while a Save waits for its answer, which leaves its outcome on the tab under the new name", async () => {
  await openWithText("a.do", "1");
  edit("a.do");
  S.addBanner({ b: "save-failed", path: "a.do", message: "an earlier one" });
  const writes = heldWrites();

  let saved: Promise<boolean>;
  try {
    saved = D.save("a.do");
    await until(writes.issued, "the Save's write", { tries: 200 });
    let renamed = false;
    void Ops.renameEntry("a.do", "b.do").then(() => {
      renamed = true;
    });
    await until(() => renamed, "the rename, while the Save's answer is held", { tries: 200 });
  } finally {
    writes.answer();
    writes.restore();
  }

  assert.equal(await saved, true);
  assert.equal(await stored("b.do"), "edited 1", "the rename moved the bytes Save wrote");
  assert.deepEqual(D.tabs.value, [{ path: "b.do", kind: "text", dirty: false }]);
  assert.deepEqual(S.banners.value, [], "the banner that followed the rename goes with the Save");
  assert.equal(S.toast.value, "Saved b.do");
});

test("a Save refused after a rename of its tab says so under the new name", async () => {
  await openWithText("a.do", "1");
  edit("a.do");
  S.showToast("an earlier toast");

  const writes = heldWrites(new Error("the disk is full"));
  let saved: Promise<boolean>;
  try {
    saved = D.save("a.do");
    await until(writes.issued, "the Save's write", { tries: 200 });
    await Ops.renameEntry("a.do", "b.do");
  } finally {
    writes.answer();
    writes.restore();
  }

  assert.equal(await saved, false);
  assert.deepEqual(S.banners.value, [{ b: "save-failed", path: "b.do", message: "the disk is full" }]);
  assert.equal(S.toast.value, "an earlier toast", "no Saved toast");
  await until(() => S.announce.value.includes("b.do couldn't be saved"), "the spoken failure", { tries: 200 });
});

test("a Save refused after its tab closed raises no banner, and says so", async () => {
  await openWithText("gone.do", "1");
  edit("gone.do");

  const writes = heldWrites(new Error("the disk is full"));
  let saved: Promise<boolean>;
  try {
    saved = D.save("gone.do");
    await until(writes.issued, "the Save's write", { tries: 200 });
    D.close("gone.do");
  } finally {
    writes.answer();
    writes.restore();
  }

  assert.equal(await saved, false);
  assert.deepEqual(S.banners.value, []);
  await until(() => S.announce.value.includes("gone.do couldn't be saved"), "the spoken failure", { tries: 200 });
});

test("a Save that answers after its tab was closed and opened again leaves the new tab's banners", async () => {
  await openWithText("a.do", "1");
  edit("a.do");

  const writes = heldWrites();
  let saved: Promise<boolean>;
  try {
    saved = D.save("a.do");
    await until(writes.issued, "the Save's write", { tries: 200 });
    D.close("a.do");
    await openFile("a.do");
    S.addBanner({ b: "run-changed", path: "a.do" });
  } finally {
    writes.answer();
    writes.restore();
  }

  assert.equal(await saved, true);
  assert.deepEqual(S.banners.value, [{ b: "run-changed", path: "a.do" }]);
  assert.equal(S.toast.value, "Saved a.do");
});

test("a Save that answers after a rename notes the form it wrote, not the new name's", async () => {
  await openWithText("a.do", "\u{FEFF}a\n");
  edit("a.do");

  const writes = heldWrites();
  let saved: Promise<boolean>;
  try {
    saved = D.save("a.do");
    await until(writes.issued, "the Save's write", { tries: 200 });
    await Ops.renameEntry("a.do", "b.csv");
  } finally {
    writes.answer();
    writes.restore();
  }

  assert.equal(await saved, true);
  assert.equal(await stored("b.csv"), "edited a\n", "the do-file was written with no BOM");

  edit("b.csv");
  assert.equal(await D.save("b.csv"), true);
  assert.equal(await stored("b.csv"), "edited edited a\n", "the BOM does not come back");
});

for (const by of ["reload", "run"] as const)
  for (const answer of ["done", "refused"] as const)
    test(`a Save whose answer (${answer}) comes after a ${by} replaced the tab's text leaves the new text and its banners alone`, async () => {
      await openWithText("out.log", "old");
      const writes = heldWrites(answer === "refused" ? new Error("the disk is full") : undefined);
      let saved: Promise<boolean>;
      try {
        saved = D.save("out.log");
        await until(writes.issued, "the Save's write", { tries: 200 });
        writes.restore();

        await store.write("out.log", bytes("the run's"));
        if (by === "reload") {
          await reloadFromStore("out.log", undefined);
        } else {
          await afterRun([{ name: "out.log", status: "modified", bytes: 9 }]);
        }
        assert.equal(D.textOf("out.log"), "the run's");
        S.addBanner({ b: "run-changed", path: "out.log" });
      } finally {
        writes.answer();
        writes.restore();
      }

      assert.equal(await saved, answer === "done");
      assert.equal(tab("out.log")?.dirty, false, "compared with the run's text, not the Save's");
      assert.deepEqual(S.banners.value, [{ b: "run-changed", path: "out.log" }]);
    });

test("Save with no tab named saves the active tab, not the first", async () => {
  await openWithText("a.do", "1");
  await openWithText("b.do", "2");
  edit("a.do");
  edit("b.do");
  assert.equal(D.activeTab.value, "b.do");

  assert.equal(await D.save(), true);
  assert.deepEqual([await stored("a.do"), await stored("b.do")], ["1", "edited 2"]);
});

test("a rename pressed before a Save decides the BOM by the new name, and the form as written is the file's from then on", async () => {
  await openWithText("a.csv", "\u{FEFF}a\n");
  edit("a.csv");

  const open = await hold();
  const renamed = Ops.renameEntry("a.csv", "b.do");
  const saved = D.save("a.csv");
  open();

  await renamed;
  assert.equal(await saved, true);
  assert.equal(await stored("b.do"), "edited a\n", "a do-file is written with no BOM");

  await Ops.renameEntry("b.do", "c.csv");
  edit("c.csv");
  assert.equal(await D.save("c.csv"), true);
  assert.equal(await stored("c.csv"), "edited edited a\n", "the BOM does not come back");
});

test("Save against a rename that retypes its clean tab (a.do to a.dta): nothing is written", async () => {
  await openWithText("a.do", "1");
  const open = await hold();

  const renamed = Ops.renameEntry("a.do", "a.dta");
  const saved = D.save("a.do");
  open();
  await renamed;

  assert.equal(await saved, false);
  assert.deepEqual(D.tabs.value, [{ path: "a.dta", kind: "dta", dirty: false }]);
  assert.equal(await stored("a.dta"), "1");
  assert.equal(await has("a.do"), false);
});

test("Save against delete: a delete pressed before it closes the tab, and nothing is written", async () => {
  await openWithText("a.do", "1");
  edit("a.do");

  const open = await hold();
  const deleted = Ops.deleteEntries(["a.do"]);
  const saved = D.save("a.do");
  open();
  await deleted;

  assert.equal(await saved, false);
  assert.equal(await has("a.do"), false);
  assert.deepEqual(D.tabs.value, []);
  assert.deepEqual(S.banners.value, []);
});

test("Save rule: an upload's Replace of the tab whose turn comes before a pending Save cancels it: the store keeps the upload, the tab shows it clean", async () => {
  await openWithText("a.do", "mine");
  edit("a.do");

  const done = Up.upload([{ path: "a.do", data: bytes("uploaded") }]);
  await awaitClash();

  const open = await hold();
  S.closeDialog();

  Up.answerClash({ replace: true, isForRest: false });
  await sleep(0);
  const saved = D.save("a.do");
  open();
  await done;

  assert.equal(await saved, false);
  assert.equal(await stored("a.do"), "uploaded");
  assert.equal(D.textOf("a.do"), "uploaded");
  assert.equal(tab("a.do")?.dirty, false);
  assert.deepEqual(S.banners.value, []);
});

test("an upload's Replace answered while a Save of the tab waits: the Save writes first, the upload asks again (the file changed), and Replace leaves the upload in the store and the tab, clean", async () => {
  await openWithText("a.do", "mine");
  edit("a.do");
  const done = Up.upload([{ path: "a.do", data: bytes("uploaded") }]);
  await awaitClash();
  const open = await hold();
  const edited = D.textOf("a.do");

  const saved = D.save("a.do");
  const { write } = store;
  const writes: string[] = [];
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    open();
  };

  // after 50 ms at the latest: the upload's write waits for its turn, as it should
  store.write = (...args: Parameters<typeof write>) => {
    writes.push(text(args[1]));
    const w = write.apply(store, args);
    release();
    return w;
  };
  const timer = setTimeout(release, 50);

  const clashDialogs = new Set<unknown>();
  const stopCounting = effect(() => {
    if (S.dialog.value?.d === "clash") clashDialogs.add(S.dialog.value);
  });

  const stop = answerClashes({ replace: true, isForRest: false });

  try {
    await done;
    await saved;
  } finally {
    stop();
    stopCounting();
    clearTimeout(timer);
    store.write = write;
  }

  assert.equal(writes[0], edited, "the Save writes first");
  assert.equal(writes.at(-1), "uploaded", "the upload's Replace writes last");
  assert.equal(clashDialogs.size, 2, "the upload asks again: the file changed while it was asked");
  assert.equal(await stored("a.do"), "uploaded", "the later action, the upload's Replace, wins");
  assert.equal(D.textOf("a.do"), "uploaded");
  assert.equal(tab("a.do")?.dirty, false);
});

test('Save rule: "Reload from the run" whose turn comes before a pending Save of the edited tab cancels it: the store keeps the run\'s text', async () => {
  await openWithText("out.log", "old");
  edit("out.log");
  await store.write("out.log", bytes("the run's"));
  S.addBanner({ b: "run-changed", path: "out.log" });

  const open = await hold();
  const reloaded = reloadFromStore("out.log", undefined);
  const saved = D.save("out.log");
  open();
  await reloaded;

  assert.equal(await saved, false);
  assert.equal(await stored("out.log"), "the run's");
  assert.equal(D.textOf("out.log"), "the run's");
  assert.equal(tab("out.log")?.dirty, false);
  assert.deepEqual(S.banners.value, [], "no save-failed banner, the run-changed one gone with the reload");
});

test("Save rule: a run's text shown in the tab in a turn before a pending Save's cancels the Save: the store keeps the run's text", async () => {
  await openWithText("t.csv", "old");

  const open = await hold();
  await store.write("t.csv", bytes("the run's"));
  const ran = afterRun([{ name: "t.csv", status: "modified", bytes: 9 }]);
  const saved = D.save("t.csv");
  open();
  await ran;

  assert.equal(D.textOf("t.csv"), "the run's", "shown");
  assert.equal(await saved, false);
  assert.equal(await stored("t.csv"), "the run's");
  assert.equal(tab("t.csv")?.dirty, false);
});

test("a run against unsaved edits (afterRun keeps them): a Save pressed while it waits still writes, and replaces the run's version", async () => {
  await openWithText("out.log", "old");
  edit("out.log");

  const open = await hold();
  await store.write("out.log", bytes("the run's"));
  const ran = afterRun([{ name: "out.log", status: "modified", bytes: 9 }]);

  const { write } = store;
  let bannerAtWrite: boolean | null = null;
  store.write = (path, data) => {
    bannerAtWrite = S.banners.value.some((b) => b.b === "run-changed");
    return write.call(store, path, data);
  };

  let saved: Promise<boolean>;
  try {
    saved = D.save("out.log");
    open();
    await ran;
    await saved;
  } finally {
    store.write = write;
  }

  assert.equal(bannerAtWrite, true, "the run kept the edits and said so before the Save's turn wrote");
  assert.equal(D.textOf("out.log"), "edited old", "kept");
  assert.equal(await saved, true);
  assert.equal(await stored("out.log"), "edited old");
  assert.equal(tab("out.log")?.dirty, false);
  assert.deepEqual(S.banners.value, [], "the run-changed banner goes with the Save");
});

/** Reads answer after 10 ms and writes after 30 ms, each issued at once. */
let readIssued: Promise<void> = Promise.resolve();
function delayStore() {
  const { read, write } = store;
  let issued = () => {};

  readIssued = new Promise((resolve) => {
    issued = resolve;
  });

  store.read = (path) => {
    const x = read.call(store, path);
    issued();
    return sleep(10).then(() => x);
  };

  store.write = (path, data) => {
    const w = write.call(store, path, data);
    return sleep(30).then(() => w);
  };
  return () => {
    store.read = read;
    store.write = write;
  };
}

test("Save against a run's read: a Save pressed while the run's read of its clean tab waits writes nothing; the run's text is shown, clean, and stays in the store", async () => {
  await openWithText("t.csv", "old");
  await store.write("t.csv", bytes("the run's"));

  const restore = delayStore();
  let saved: Promise<boolean>;
  try {
    const ran = afterRun([{ name: "t.csv", status: "modified", bytes: 9 }]);
    await readIssued; // the read is issued before the Save is pressed
    saved = D.save("t.csv");
    await ran;
    await saved;
  } finally {
    restore();
  }

  assert.equal(await saved, false);
  assert.equal(await stored("t.csv"), "the run's");
  assert.equal(D.textOf("t.csv"), "the run's");
  assert.equal(tab("t.csv")?.dirty, false);
});

test("a Save whose turn comes before a reload's writes first: the reload then reads what it wrote, and the tab is clean", async () => {
  await openWithText("out.log", "old");
  edit("out.log");
  await store.write("out.log", bytes("the run's"));

  const open = await hold();
  const saved = D.save("out.log");
  const reloaded = reloadFromStore("out.log", undefined);
  open();
  await reloaded;

  assert.equal(await saved, true);
  assert.equal(await stored("out.log"), "edited old");
  assert.equal(D.textOf("out.log"), "edited old");
  assert.equal(tab("out.log")?.dirty, false);
});

test("Save rule: a Save pressed while a reload of the edited tab waits on its store read writes nothing; the reload wins", async () => {
  await openWithText("out.log", "old");
  edit("out.log");
  await store.write("out.log", bytes("the run's"));

  const restore = delayStore();
  let saved: Promise<boolean>;
  try {
    const reloaded = reloadFromStore("out.log", undefined);
    await readIssued; // the reload's read is issued before the Save's write
    saved = D.save("out.log");
    await reloaded;
    await saved;
  } finally {
    restore();
  }

  assert.equal(await saved, false);
  assert.equal(await stored("out.log"), "the run's");
  assert.equal(tab("out.log")?.dirty, false);
});
