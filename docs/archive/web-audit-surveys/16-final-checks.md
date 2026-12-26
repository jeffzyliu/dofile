# The audit's final checks (2026-12-26)

Five read-only agents (Opus) on `main` at ec5b38bb: three hunted for lost work, two checked the audit's goals
(`docs/web-audit-plan.md`, "After phase 3"). Most findings were reproduced in Node; none in a real browser.

## Lost or hidden work

| Finding | How likely | Outcome |
|---|---|---|
| A save or erase to a full path whose folder is not here hits the same-named file at the top (`pathshim.py`) | plausible | #222 refuses it, a stopgap; the question behind it is in the icebox |
| `save /tmp/x.dta` says saved and is never kept | plausible | icebox, with the path question |
| A file renamed just as its run ends, or a reset just after a run's files are stored: the tab shows the old text as saved, and Save replaces the run's file | rare | #223 |
| An open log comes loose when its file or folder is renamed | rare | #223 |
| Renaming the folder a do-file `cd`'d into sends the next save to the folder above | rare | #223: the current folder follows |
| A failed Delete says nothing; any failed read says "the file is gone" | rare | #223 |
| A first visit cut short leaves half the sample for good | rare | #223 |
| An upload whose bytes never arrive blocks later ones silently | rare | #223 says so; it still waits |
| After a take-over, the old tab's run can replace the new tab's save | very rare | icebox: an owner number in the database |
| Store calls that land after the 30 s limit (an upload's Replace, a rename) leave the tab behind | needs a stuck store | icebox, as before |
| A start that never answers; a damaged cached start file | rare | icebox, as before |
| Two files of one name in one upload: the last is kept and the toast counts one | rare | open; a test expects it |
| One accented name in two Unicode forms gives two rows that look the same | rare | open |

What held: the store's rule that a page change during a run wins, late answers, Break as a run ends, taking over and back, a new
build under an open tab, and the late-rename fix (2,800 random rounds).

## The goals

| Goal | Verdict |
|---|---|
| 1. Logic in plain, testable TypeScript | mostly; the run commands and `RunControls`' state table are in `.tsx` |
| 2. One door to each piece of state | met for the engine, store and run; not for the layout and tree signals |
| 3. Order by construction | met in the machine and the file turns; not for `editorCommands`, which do nothing until the editor mounts |
| 4. Decide from kinds, not text | met for the engine's errors; #223 for the store's reads; not for `matrix.ts` and `log/notes.ts` |
| 5. One place for each fact | not met: see below |
| 6. Rules checked by tools | mostly; some checks match text and miss cases |

One cause is behind several findings of both checks: **a file's name is its only identity**, so every part that holds a name (a
tab, a run, the engine's copy) has to be told of a rename. #223 passes renames on as renames. File ids would be the thorough
answer and are not planned.

### Left for section 8 of the plan

1. The run commands (`Editor.tsx`: `runFile`, `runSelection`, `runEither`, `goToLine`) move to a controller, and `editorCommands` goes.
2. `RunControls.tsx`' table from the engine's state to Run and Break moves to `.ts`, with no default case.
3. `split`, `wrap`, `outputTab`, `currentDir` and `rovingPath` become read-only outside their modules.
4. "Is a do-file" is spelled three times (`runnable.ts`, `codemirror.ts`, `ran-over.ts`); `.dofile` and `within` twice (`store.ts`, `lib/files`).
5. `matrix.ts` reports every error as "the engine isn't running".
6. `log/notes.ts` decides from the log's words; a new engine version that rewords them drops the note with every test passing.
7. The breakpoints 699.98 and 1199.98 px are repeated in the stylesheets and `main.tsx`; nothing pins them.
8. The Grit rule on timers misses `focusNow`, `save` and `fileTurn`. `imports.test.ts` finds state sets by text and in `.tsx` only, lets a
   mutable `const` object into the pure machine, and has the state names typed by hand.
