import { effect } from "@preact/signals-core";

import type { Dialog, FileInfo } from "#app/types.ts";

import { SequentialPromiseQueue } from "#app/lib/async/promise-queue.ts";
import { CONTROL } from "#stata/quote.ts";

import { closeDialog, dialog, openDialog, showToast } from "#app/state/notices.ts";

import type { Expectation } from "#engine/store.ts";
import { isConflict } from "#engine/store.ts";

import type { Seen } from "./documents.ts";
import { isUnchanged, seenText } from "./documents.ts";
import { followStored, isOpenUnsaved, replaceStored } from "./file-follow.ts";
import type { Io, Turn } from "./file-turns.ts";
import { fileTurn } from "./file-turns.ts";

let asked: { facts: ClashFacts; answer: ((a: ClashAnswer) => void) | null } | null = null;

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

const noDialog = () =>
  new Promise<void>((resolve) => {
    const stop = effect(() => {
      if (dialog.value === null) {
        // later, as the first run comes before `stop` is set
        queueMicrotask(() => {
          stop();
          resolve();
        });
      }
    });
  });

const uploadQueue = new SequentialPromiseQueue();
const MAX_TRIES_SINCE_ANSWER = 3;
const SLOW_READ_MS = 10_000;

async function uploadNow(items: Incoming[], words: WordsOf): Promise<string[]> {
  if (!items.length) return [];

  const writtenPaths: string[] = [];
  let failedCount = 0;

  /** True when written, false when it failed, or the file found where `expected` said otherwise. */
  function* writeItem(
    io: Io,
    item: Incoming,
    expected?: Expectation,
    isReplace = false,
    seen = seenText(item.path), // read before the write, so that what is typed during it is kept
  ): Turn<boolean | FileInfo> {
    try {
      if (CONTROL.test(item.path)) throw new Error("a name with a control character");
      yield* io.write(item.path, item.data, expected);
    } catch (e) {
      if (isConflict(e) && e.found === null && expected !== "absent") {
        return yield* writeItem(io, item, undefined, isReplace, seen);
      }
      if (isConflict(e) && e.found?.dir === false) return e.found;
      failedCount++;
      console.warn(`[dofile] upload ${item.path}: ${(e as Error)?.message ?? e}`);
      return false;
    }

    writtenPaths.push(item.path);
    if (isReplace) {
      replaceStored(item.path, item.data, seen, { by: words, notText: "close" });
    } else {
      followStored(item.path, item.data, words);
    }
    return true;
  }

  const itemByPath = new Map(items.map((item) => [item.path, item]));
  const clashes: Incoming[] = [];

  let alreadyStoredCount = 0;

  await fileTurn(function* (io) {
    const storedByPath = new Map((yield* io.list()).map((f) => [f.path, f]));
    for (const item of itemByPath.values()) {
      if (storedByPath.get(item.path)?.dir === false && !CONTROL.test(item.path)) {
        if (!isOpenUnsaved(item.path) && (yield* holds(io, item))) {
          alreadyStoredCount++;
        } else {
          clashes.push(item);
        }
      } else if (!storedByPath.has(item.path) && isOpenUnsaved(item.path)) {
        clashes.push(item);
      } else if (typeof (yield* writeItem(io, item, storedByPath.has(item.path) ? undefined : "absent")) === "object") {
        clashes.push(item);
      }
    }
  });

  const unaskedCount = writtenPaths.length + alreadyStoredCount;

  let answerForRest: boolean | null = null;

  let storedWhenRestDecided = new Map<string, FileInfo | null>();
  let lastClashDialog: Dialog = null;

  for (const [index, clash] of clashes.entries()) {
    let willReplace: boolean | null = answerForRest;

    // what a Replace may write over: the file as the visitor was shown it, nothing newer
    let expectedStored: Expectation | undefined = answerForRest
      ? (storedWhenRestDecided.get(clash.path) ?? "absent")
      : undefined;
    let changedWhileAsked = false;
    let askedAboutUnsaved = false;
    let seen: Seen | undefined;

    // every retry asks again first, so reaching the limit is a bug
    let triesSinceAnswer = 0;

    for (;;) {
      // "Do the same" does not cover unsaved edits: they get their own question
      const hasUnsavedEdits = isOpenUnsaved(clash.path);
      if (
        changedWhileAsked ||
        willReplace === null ||
        (willReplace === true && hasUnsavedEdits && !askedAboutUnsaved)
      ) {
        while (dialog.value !== null) await noDialog();

        const storedNow = await fileTurn((io) => io.info(clash.path));

        // another dialog may have opened during the read
        if (dialog.value !== null) continue;

        if (storedNow === null && !hasUnsavedEdits) {
          willReplace = true;
          expectedStored = "absent";
        } else {
          expectedStored = storedNow ?? "absent";
          askedAboutUnsaved = hasUnsavedEdits;
          triesSinceAnswer = 0;
          const reply = await askClash(clash, index, clashes.length, {
            path: clash.path,
            yours: storedNow && { size: storedNow.size, mtime: storedNow.mtime },
            uploadedBytes: clash.data.byteLength,
            unaskedCount,
            remainingCount: clashes.length - index - 1,
            hasUnsavedEdits,
            changedWhileAsked,
            words: WORDS[words],
          });

          lastClashDialog = reply.shown;
          seen = seenText(clash.path);
          if (reply.answer === "stop") {
            answerForRest = willReplace = false;
          } else {
            willReplace = reply.answer.replace;
            if (reply.answer.isForRest) answerForRest = reply.answer.replace;
            if (reply.answer.isForRest && reply.answer.replace) {
              const restPaths = clashes.slice(index + 1).map((c) => c.path);
              storedWhenRestDecided = await fileTurn(function* (io) {
                const stored = new Map<string, FileInfo | null>();
                for (const p of restPaths) stored.set(p, yield* io.info(p));
                return stored;
              });
            }
          }
        }
      }

      if (!willReplace) break;

      if (++triesSinceAnswer > MAX_TRIES_SINCE_ANSWER) {
        failedCount++;
        console.warn(`[dofile] upload ${clash.path}: tried again without an answer`);
        break;
      }

      const outcome = await fileTurn(function* (io) {
        if (isOpenUnsaved(clash.path) && !(askedAboutUnsaved && isUnchanged(clash.path, seen))) return "unsaved";
        return yield* writeItem(io, clash, expectedStored, true);
      });

      if (outcome === "unsaved") {
        askedAboutUnsaved = changedWhileAsked = false;
        continue;
      }
      if (typeof outcome !== "object") break;
      changedWhileAsked = true;
    }
  }

  if (lastClashDialog !== null) closeDialog(lastClashDialog);

  if (words === "sample") {
    if (failedCount) {
      showToast("Couldn't restore the sample", "error");
    } else if (writtenPaths.length) {
      showToast("Sample restored");
    } else if (!clashes.length) {
      showToast("The sample is already here");
    }
  } else {
    const uploadedCount = writtenPaths.length + alreadyStoredCount;
    if (!uploadedCount && !failedCount) return writtenPaths;
    const summary = `${uploadedCount} ${plural(uploadedCount, "file", "files")} uploaded`;
    showToast(failedCount ? `${summary} · ${failedCount} failed` : summary, failedCount ? "error" : undefined);
  }
  return writtenPaths;
}

async function askClash(
  clash: Incoming,
  index: number,
  clashCount: number,
  facts: ClashFacts,
): Promise<{ answer: ClashAnswer; shown: Dialog }> {
  const shown: Dialog = { d: "clash", path: clash.path, index: index + 1, total: clashCount };

  const answer = await new Promise<ClashAnswer>((resolve) => {
    asked = { facts, answer: resolve };
    openDialog(shown);

    // Another dialog can take this one's place. That counts as Esc, or the uploads would wait for ever.
    const stop = effect(() => {
      if (dialog.value === shown) return;
      queueMicrotask(() => {
        stop();
        if (asked?.answer === resolve) answerClash("stop");
      });
    });
  });

  asked = null;
  return { answer, shown };
}

function* holds(io: Io, { path, data }: Incoming): Turn<boolean> {
  try {
    const mine = yield* io.read(path);
    return mine.length === data.length && mine.every((x, i) => x === data[i]);
  } catch {
    return false;
  }
}

type WordsOf = keyof typeof WORDS;

export interface Incoming {
  path: string;
  data: Uint8Array;
}

export const WORDS = {
  upload: {
    title: (path: string) => `${path} is already here`,
    openTitle: (path: string) => `${path} is still open here`,
    question: "The upload has a file with the same name. Keep yours, or replace it with the uploaded one?",
    replace: "Replace with uploaded",
    theirs: "uploaded",
    others: (n: number) => `the other ${n === 1 ? "file is" : `${n} files are`} uploaded`,
    changedTitle: (path: string) => `${path} changed while you were deciding`,
    changedQuestion: "It was saved again since you were asked. Keep yours, or replace it with the uploaded one?",
  },
  sample: {
    title: (path: string) => `${path} differs from the sample`,
    openTitle: (path: string) => `${path} is still open here`,
    question: "Keep yours, or replace it with the sample's? Your other files are untouched.",
    replace: "Replace with the sample",
    theirs: "sample",
    others: (n: number) => `the other ${n === 1 ? "file is" : `${n} files are`} in place`,
    changedTitle: (path: string) => `${path} changed while you were deciding`,
    changedQuestion: "It was saved again since you were asked. Keep yours, or replace it with the sample's?",
  },
};

export interface ClashFacts {
  path: string;
  // null: the file is gone, but its tab has unsaved edits
  yours: { size: number; mtime: number } | null;
  uploadedBytes: number;
  unaskedCount: number;
  remainingCount: number;
  hasUnsavedEdits: boolean;
  changedWhileAsked: boolean;
  words: (typeof WORDS)[WordsOf];
}

/** "stop" is Esc: keep yours, for this clash and all the rest. */
export type ClashAnswer = { replace: boolean; isForRest: boolean } | "stop";

export const clashNow = () => asked?.facts ?? null;

export function answerClash(a: ClashAnswer) {
  const give = asked?.answer;
  if (asked) asked.answer = null;
  give?.(a);
}

/** `items` may still be on their way: the upload queues now, so two quick drops apply in order. */
export async function upload(items: Incoming[] | Promise<Incoming[]>, words: WordsOf = "upload"): Promise<string[]> {
  const read = Promise.resolve(items);
  // it may fail before its turn comes; the task below reports that
  read.catch(() => {});
  return uploadQueue.enqueue(async () => {
    // a file in a cloud folder may first have to arrive, and every later upload waits for it
    const slow = setTimeout(() => showToast("Still reading the files to upload"), SLOW_READ_MS);
    return uploadNow(await read.finally(() => clearTimeout(slow)), words);
  });
}
