# 3.6 review: the engine, the store, the scripts and the controllers

Read at 5b4b1dab, against 6b1c85f4 (live) and e711ba0 (the start of the audit). Written before the audit's log, plan and
reviews were read; what the log or the icebox already has is marked at the end.

**Verdict: nothing here must be fixed before this goes to `main`.** One should-fix (a line of SPEC) and eight notes.

## How it was checked

- The code of the three revisions was printed without types, comments and blank lines, then compared. For 6b1c85f4 to
  5b4b1dab that leaves renames, named constants, merged helpers, moved code and exports made private, and one change a
  visitor can see: opening a file the store does not answer for in 30 s now shows "Couldn't open a.do. Try again."
  (`web/src/app/controllers/file-open.ts:77`), where nothing was said before. It is deliberate and has a test.
- What is stored, sent to the worker and run is the same in both. The three Python files differ by one default argument
  that no caller used, and by comments.
- From e711ba0 no behaviour was found lost: the listeners, the timers, the order of the starts in `main.tsx`, the error
  paths of the download, the start, Break, the sync and the after-run write.
- The Node tests ran in a scratch copy: 701 passed. The six
  failures came from what the copy lacked: git, `.github/` and the `VENDORED` stamp.
- Eight lines were taken out one at a time, and the Node tests run each time. Five were noticed. The others: note 6, the
  drop of a damaged heap file from the Cache (guarded in `e2e/start-and-lock.spec.ts`, not in Node), and one listener of
  `watchViewport`'s `stop`, which the page never calls.

## Should-fix

1. **SPEC names a field that is gone.** `docs/design/SPEC.md:924` says a `StoreConflict` carries `now`, the record at the
   path. This branch renamed it to `found` (`web/src/engine/store.ts:121`). Section 7 is the store's contract, so the
   line should follow. Brought by this branch.

## Notes

1. **A rename that was done, then a read that is not answered.** `web/src/app/controllers/file-ops.ts:54-103`. State:
   `s.dta` is open in a tab. Action: rename it to `s.csv`; the store renames, but does not answer the read that follows
   within 30 s. Result, run in Node: the store has `s.csv`, the tab is still `s.dta`, and the name field stays open with
   "That name isn't allowed." The log's run heads already have the new name. The turn ends at the read, before the tabs
   move. It needs a browser whose storage hangs between two calls, and no bytes are lost. No test covers it. Live too;
   at e711ba0 there was no time limit.
2. **A rename the store fails says "That name isn't allowed."** `web/src/app/controllers/file-rename.ts:166`. SPEC asks
   for this sentence when the store refuses. A disk error and a time limit get it too, and there it is false (a disk error
   was run in Node). Live too, and at e711ba0.
3. **A time limit nobody hears.** `web/src/app/controllers/files.ts:93`: after a take-over each open tab is read again with
   `void followOpen(...)`. A read not answered in time rejects with no handler, so the console has an unhandled rejection
   rather than a `[dofile]` line. Read in the code, not run. Live too.
4. **SPEC on a failed sync says two things.** The `sync` row of section 6 and the first rule of section 7 say that a
   `/work` that cannot take a change "is said on the console"; "Failures" in section 7 says that the worker is replaced,
   which is what the code does (`web/src/engine/client.ts:690`). Live too.
5. **SPEC's `MountArgs` has no `memcap`** (`docs/design/SPEC.md:808`, `web/src/engine/types.ts:107`). Live too.
6. **No Node test notices the download's `abort` listener left behind** (`web/src/engine/client.ts:424`). The line is
   there and right. Live too.
7. **Small leftovers.** `runNow` in `web/src/engine/worker.ts` has a bare block around its body, and `toBase64` is in
   `controllers/file-open.ts` while `fromBase64` is in `lib/files/bytes.ts`. Three exported lists declare several names in
   one statement (`state/notices.ts:58`, `engine/lazy-part.ts:32` and `:39`), which STYLE.md rules out and says Biome
   checks; Biome lets these pass. Live too.

8. **SPEC on the graphics part's place in the Cache.** Section 6 says that the part is put there "only once the part has
   arrived whole at its listed size". The code puts it there first and compares the size after
   (`web/src/engine/client.ts:548-554`), so a part cut short stays and is read again at each try. This review did not find
   the fault itself; the log has it. That SPEC says the opposite is new. Live too.

## What was already known

Marked after the findings were written, from the log's "Found and left" and `docs/icebox.md`.

- Note 2: known for a rename that times out. That a disk error gets the same words is not in the list.
- Note 8: the fault is known, the line of SPEC is not.
- Note 1: the icebox has a neighbour (a store call that lands after its 30 s), not this case, where the rename was
  answered and the read after it was not.
- The should-fix and notes 3 to 7: not in either list.

## Not checked

- No browser was started: focus, the iPhone keyboard, the real Cache, Web Locks and Break are judged from the code and the
  Node tests.
- No build, snapshot, stage or e2e run was made, as heavy checks were running in the worktree.
- The views, the styles and the landing pages are the other review's.
