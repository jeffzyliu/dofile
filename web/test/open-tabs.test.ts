import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "fake-indexeddb/auto";

import { bytes, emptyStore, tick, until } from "./helpers.ts";

const memory = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => void memory.set(k, v),
    removeItem: (k: string) => void memory.delete(k),
  },
});

const { S } = await import("./state-all.ts");
const { store } = await import("#app/controllers/store.ts");
const { block, connectFiles, own } = await import("#app/controllers/files.ts");
const { openFile } = await import("#app/controllers/file-open.ts");
const { renameEntry } = await import("#app/controllers/file-ops.ts");
const D = await import("#app/controllers/documents.ts");

const KEY = "dofile.tabs";
const kept = () => JSON.parse(memory.get(KEY) ?? "null");
const keep = (paths: string[], active: string | null) => memory.set(KEY, JSON.stringify({ paths, active }));
const open = () => D.tabs.value.map((t) => t.path);

connectFiles(store, { persisted: async () => true, persist: async () => true } as never);

// The module remembers that it has restored, as a page does, so each visit loads a copy of its own.
let visits = 0;
let stop = () => {};
async function visit(): Promise<typeof import("#app/controllers/open-tabs.ts")> {
  stop();
  for (const t of D.tabs.value) D.close(t.path);
  const page = await import(new URL(`../src/app/controllers/open-tabs.ts?visit=${visits++}`, import.meta.url).href);
  stop = page.startKeepingTabs();
  return page;
}

beforeEach(async () => {
  stop();
  store.blocked = false;
  await emptyStore(store);
  for (const t of D.tabs.value) D.close(t.path);
  for (const b of S.banners.value) S.dismiss(b);
  S.showToast("");
  memory.clear();
  for (const path of ["a.do", "b.do", "c.do", "d.dta"]) await store.write(path, bytes(`* ${path}\n`));
});

test("a reload opens the same tabs in the same order, with the same one shown", async () => {
  await (await visit()).restoreTabs();
  for (const path of ["c.do", "d.dta", "a.do"]) await openFile(path);
  D.activate("c.do");

  await (await visit()).restoreTabs();
  assert.deepEqual(open(), ["c.do", "d.dta", "a.do"]);
  assert.equal(D.activeTab.value, "c.do");
  assert.equal(D.textOf("c.do"), "* c.do\n");
  assert.deepEqual(
    D.tabs.value.map((t) => t.dirty),
    [false, false, false],
  );
});

test("a closed tab and a renamed one are kept as they are now; with every tab closed nothing is kept", async () => {
  await (await visit()).restoreTabs();
  for (const path of ["a.do", "b.do"]) await openFile(path);
  await renameEntry("a.do", "z.do");
  assert.deepEqual(kept(), { paths: ["z.do", "b.do"], active: "b.do" });

  D.close("b.do");
  assert.deepEqual(kept(), { paths: ["z.do"], active: "z.do" });
  D.close("z.do");
  assert.equal(kept(), null);
});

test("a file that is gone, or is not text any more, is left out without a word; the last tab stands in for the one shown", async () => {
  await store.write("b.do", Uint8Array.of(0xff, 0xfe, 0x00));
  keep(["a.do", "gone.do", "gone.dta", "b.do", "c.do"], "gone.do");

  await (await visit()).restoreTabs();
  assert.deepEqual(open(), ["a.do", "c.do"]);
  assert.equal(D.activeTab.value, "c.do");
  assert.deepEqual(S.banners.value, []);
  assert.equal(S.toast.value || "", "");
  assert.deepEqual(kept(), { paths: ["a.do", "c.do"], active: "c.do" });
});

test("a file opened while the tabs come back stays the one shown", async () => {
  keep(["a.do", "b.do"], "a.do");
  const page = await visit();
  const opened = openFile("c.do");
  await Promise.all([page.restoreTabs(), opened]);
  assert.deepEqual(open(), ["c.do", "a.do", "b.do"]);
  assert.equal(D.activeTab.value, "c.do");
});

test("nothing is written before the tabs are back, nor by a tab that does not own the files", async () => {
  keep(["a.do"], "a.do");
  const page = await visit();
  await tick();
  assert.deepEqual(kept(), { paths: ["a.do"], active: "a.do" });

  store.blocked = true;
  await page.restoreTabs();
  assert.deepEqual(open(), []);

  store.blocked = false;
  await page.restoreTabs();
  store.blocked = true; // another tab took over
  D.close("a.do");
  assert.deepEqual(kept(), { paths: ["a.do"], active: "a.do" });
});

test("taking over again keeps this tab's own tabs, and opens the other's when it has none", async () => {
  const page = await visit();
  await page.restoreTabs();
  await openFile("a.do");
  keep(["b.do"], "b.do");
  await page.restoreTabs();
  assert.deepEqual(open(), ["a.do"]);
  assert.deepEqual(kept(), { paths: ["a.do"], active: "a.do" });

  D.close("a.do");
  keep(["b.do"], "b.do");
  await page.restoreTabs();
  assert.deepEqual(open(), ["b.do"]);
});

test("when the store cannot list its files, the record stays for the next visit", async () => {
  keep(["a.do", "b.do"], "a.do");
  const { list } = store;
  store.list = async () => {
    throw new Error("the disk is gone");
  };
  try {
    await (await visit()).restoreTabs();
  } finally {
    store.list = list;
  }
  assert.deepEqual(open(), []);
  assert.deepEqual(kept(), { paths: ["a.do", "b.do"], active: "a.do" });
});

test("a record that is not one is ignored", async () => {
  for (const text of ["", "{", "null", "[]", '{"paths":"a.do"}', '{"paths":[1,null]}']) {
    memory.set(KEY, text);
    await (await visit()).restoreTabs();
    assert.deepEqual(open(), [], text);
  }
});

test("the tab that comes to own the files opens them", async () => {
  stop();
  keep(["a.do"], "a.do");
  store.blocked = true;
  own();
  await until(() => open().length > 0, "the kept tab opens", { tries: 200 });
  assert.deepEqual(open(), ["a.do"]);
  block();
});
