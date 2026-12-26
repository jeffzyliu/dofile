// An upload into the store (docs/design/SPEC.md, sections 3.1 and 3.10) and its clash dialog. Each write takes a turn
// (file-turns.ts); a replaced open file is reloaded in its tab (documents.ts).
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

/** The clash being asked; `answer` is null once it was given. */
let asked: { facts: ClashFacts; answer: ((a: ClashAnswer) => void) | null } | null = null;

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** Resolves once no dialog is open (at once when none is). */
const noDialog = () =>
  new Promise<void>((resolve) => {
    const stop = effect(() => {
      if (dialog.value === null)
        queueMicrotask(() => {
          stop();
          resolve();
        });
    });
  });

const uploadQueue = new SequentialPromiseQueue();
const MAX_TRIES_SINCE_ANSWER = 3;

async function uploadNow(items: Incoming[], words: WordsOf): Promise<string[]> {
  if (!items.length) return [];

  const writtenPaths: string[] = [];
  let failedCount = 0;

  /** Write `item` (in a turn's body), expecting `expected` at its path (none: whatever is there); its open tab follows,
   *  or is reloaded by a replace. True once written, false when refused (counted), or the file found when the expectation
   *  fails. */
  function* writeItem(
    io: Io,
    item: Incoming,
    expected?: Expectation,
    isReplace = false,
    seen = seenText(item.path), // before the write: what is typed during it is kept
  ): Turn<boolean | FileInfo> {
    try {
      if (CONTROL.test(item.path)) throw new Error("a name with a control character");
      yield* io.write(item.path, item.data, expected);
    } catch (e) {
      if (isConflict(e) && e.found === null && expected !== "absent") {
        // deleted since it was asked about: written unasked
        return yield* writeItem(io, item, undefined, isReplace, seen);
      }
      if (isConflict(e) && e.found?.dir === false) return e.found;
      failedCount++;
      console.warn(`[dofile] upload ${item.path}: ${(e as Error)?.message ?? e}`);
      return false;
    }

    writtenPaths.push(item.path);
    if (isReplace) replaceStored(item.path, item.data, seen, { by: words, notText: "close" });
    else followStored(item.path, item.data, words);
    return true;
  }

  // the same path twice in one upload: the last one
  const itemByPath = new Map(items.map((item) => [item.path, item]));
  const clashes: Incoming[] = [];

  // the clashes that hold the uploaded bytes already: not asked, not written
  let alreadyStoredCount = 0;

  // the list, and the writes of the files that clash with none, in one turn: no page change comes between them
  await fileTurn(function* (io) {
    const storedByPath = new Map((yield* io.list()).map((f) => [f.path, f]));
    for (const item of itemByPath.values()) {
      if (storedByPath.get(item.path)?.dir === false && !CONTROL.test(item.path)) {
        if (!isOpenUnsaved(item.path) && (yield* holds(io, item))) alreadyStoredCount++;
        else clashes.push(item);
      } else if (!storedByPath.has(item.path) && isOpenUnsaved(item.path)) {
        clashes.push(item); // its file is gone, but the tab's edits are asked about
      } else if (typeof (yield* writeItem(io, item, storedByPath.has(item.path) ? undefined : "absent")) === "object")
        clashes.push(item); // a run wrote it meanwhile
    }
  });

  // "N other files uploaded" in the clash dialog
  const unaskedCount = writtenPaths.length + alreadyStoredCount;

  // "Do the same": replace (true) or keep (false) every clash left
  let answerForRest: boolean | null = null;

  // the clashes left, as they were when "Do the same" with Replace came
  let storedWhenRestDecided = new Map<string, FileInfo | null>();
  let lastClashDialog: Dialog = null;

  for (const [index, clash] of clashes.entries()) {
    let willReplace: boolean | null = answerForRest;

    // what a Replace writes over: the file as its dialog showed it, or as it was when "Do the same" decided it
    let expectedStored: Expectation | undefined = answerForRest
      ? (storedWhenRestDecided.get(clash.path) ?? "absent")
      : undefined;
    let changedWhileAsked = false; // asked again
    let askedAboutUnsaved = false; // asked with the unsaved words
    let seen: Seen | undefined; // the tab's text when that was answered

    // writes tried since the last question: every retry asks first, so more than this is a bug
    let triesSinceAnswer = 0;

    for (;;) {
      // an open file with unsaved edits is asked before "Do the same" replaces it; keeping it (Esc, Keep mine for the
      // rest) needs no question
      const hasUnsavedEdits = isOpenUnsaved(clash.path);
      if (
        changedWhileAsked ||
        willReplace === null ||
        (willReplace === true && hasUnsavedEdits && !askedAboutUnsaved)
      ) {
        while (dialog.value !== null) await noDialog(); // never over another dialog

        // not as the upload first listed it
        const storedNow = await fileTurn((io) => io.info(clash.path));

        // another dialog opened while the file was read: wait for it too
        if (dialog.value !== null) continue;

        if (storedNow === null && !hasUnsavedEdits) {
          willReplace = true; // deleted meanwhile: written without asking, as a free path
          expectedStored = "absent";
        } else {
          // a file deleted meanwhile whose tab has unsaved edits is asked, in the unsaved words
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
          if (reply.answer === "stop") answerForRest = willReplace = false;
          else {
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
        // edited since: asked in the unsaved words
        if (isOpenUnsaved(clash.path) && !(askedAboutUnsaved && isUnchanged(clash.path, seen))) return "unsaved";
        return yield* writeItem(io, clash, expectedStored, true);
      });

      if (outcome === "unsaved") {
        askedAboutUnsaved = changedWhileAsked = false;
        continue;
      }
      if (typeof outcome !== "object") break;
      changedWhileAsked = true; // the file found instead of the one expected: asked again
    }
  }

  if (lastClashDialog !== null) closeDialog(lastClashDialog);

  if (words === "sample") {
    if (failedCount) showToast("Couldn't restore the sample", "error");
    else if (writtenPaths.length) showToast("Sample restored");
    // none asked: what was asked and kept says nothing
    else if (!clashes.length) showToast("The sample is already here");
  } else {
    // the clashes replaced count too
    const uploadedCount = writtenPaths.length + alreadyStoredCount;
    if (!uploadedCount && !failedCount) return writtenPaths;
    const summary = `${uploadedCount} ${plural(uploadedCount, "file", "files")} uploaded`;
    showToast(failedCount ? `${summary} · ${failedCount} failed` : summary, failedCount ? "error" : undefined);
  }
  return writtenPaths;
}

/** Ask the clash `facts` (clash `index` + 1 of `clashCount`) in the clash dialog and wait for the answer. */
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

    // another dialog put in its place (another tab took the engine), with no answer: Esc's meaning. Here, not only
    // in the view, so an upload never waits for an answer that cannot come (the uploads after it would wait too).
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

/** The store's copy of the file is the uploaded bytes (a copy that cannot be read is not). */
function* holds(io: Io, { path, data }: Incoming): Turn<boolean> {
  try {
    const mine = yield* io.read(path);
    return mine.length === data.length && mine.every((x, i) => x === data[i]);
  } catch {
    return false;
  }
}

/** Whose words: "upload" (the default) or "sample". */
type WordsOf = keyof typeof WORDS;

export interface Incoming {
  path: string; // where it goes in the store: a folder upload keeps its folders
  data: Uint8Array;
}

/** The words of an upload's clash dialog and toast: an upload's own, or the sample's (a restore, sample.ts). */
export const WORDS = {
  upload: {
    title: (path: string) => `${path} is already here`,
    // its file is gone, its tab has unsaved edits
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

/** What the open clash dialog shows beyond the `dialog` value. */
export interface ClashFacts {
  path: string;
  // null: the store has no such file now (its tab has unsaved edits)
  yours: { size: number; mtime: number } | null;
  uploadedBytes: number; // the uploaded file's size
  // the files of the upload that clashed with none, or with a file of the same bytes (in place)
  unaskedCount: number;
  remainingCount: number; // the clashes after this one
  hasUnsavedEdits: boolean; // the file is open with unsaved edits
  changedWhileAsked: boolean; // asked again: the file changed while its dialog was open
  words: (typeof WORDS)[WordsOf];
}

/** The dialog's answer: replace this one or keep it; `isForRest`: the box "Do the same for the other n clashes".
 *  "stop" is Esc: keep yours for every clash left, and ask no more. */
export type ClashAnswer = { replace: boolean; isForRest: boolean } | "stop";

/** The clash the dialog is asking about, or null. */
export const clashNow = () => asked?.facts ?? null;

/** The clash dialog's answer (Esc and an unmount with no answer give "stop"). A second answer does nothing. */
export function answerClash(a: ClashAnswer) {
  const give = asked?.answer;
  if (asked) asked.answer = null;
  give?.(a);
}

/** Upload `items` into the store; the clash rules are SPEC sections 3.1 and 3.10. A free path whose tab is still open
 *  (its file deleted) is followed in the tab, or asked about like a clash when the tab has unsaved edits. Uploads run one
 *  at a time, in the order of the calls: two quick drops of one path apply in drop order, whichever read ends first.
 *  @param items - the items, or their read still under way (intake.ts), which the upload waits for in its place; a read
 *  that fails rejects the upload, and the uploads after it go on.
 *  @param words - "sample" for a restore (sample.ts): the dialog's and toast's words
 *  @returns the paths written */
export async function upload(items: Incoming[] | Promise<Incoming[]>, words: WordsOf = "upload"): Promise<string[]> {
  const read = Promise.resolve(items);
  // a read that fails while it waits for its place is not an unhandled rejection: the task takes it
  read.catch(() => {});
  return uploadQueue.enqueue(async () => uploadNow(await read, words));
}
