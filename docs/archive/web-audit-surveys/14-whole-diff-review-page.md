# Review of the whole audit: the page

What was reviewed: `web/src/app/views/`, `ui/` and `lib/`, `web/src/stata/`, `web/src/styles/`, `web/src/site/`, the
three HTML pages, `web/sample/`, and the browser tests of these. Head is `5b4b1dab`; "live" is `6b1c85f4`; the base is
`e711ba0`.

**Verdict: nothing to fix before main.** No must-fix, no should-fix, four notes.

## What the branch changes for a visitor

One thing: a file the store does not deliver within its time limit now opens nothing and says "Couldn't open a.do. Try
again." Before, opening from the file list then said nothing: the
promise was rejected (`controllers/file-open.ts`, `openFile`). It is
deliberate, SPEC 3.11 describes it, and `test/files-ui.test.ts` checks it. Its callers are safe with a promise that now
resolves: a rename adds no second message, "Restore the sample" no longer follows it with "Couldn't restore the sample"
(which was false: the files were there), and "Go to line" drops its request when the file is not the active tab.

The rest of the difference, with types, comments and layout taken out, is new names, named constants, shared helpers, `void`
marks, and exports made private. The CSS rules and variables it deletes (`--dur`, `--z-dialog`, `.files .file-ico`,
`.t tr.hl`, `.check .box`) have no user in the page, the tests or the design pages.

## Findings

### 1. Note: "50 rows" is written twice (this branch)

`views/output/DataTab.tsx:25` has `MORE_ROWS = 50`; `BROWSE_ROWS = 50` (`engine/types.ts:10`) is the number a run reads
and `moreRows()`'s own default. Nothing is wrong today: both are 50, and the button passes its own number. One constant
would do.

### 2. Note: a local `count` hides the imported `count` (this branch)

`lib/files/tree.ts` now imports `count` (the number formatter) for the row count, and `tabLabels` in the same file keeps a
local map of that name. It is correct, but `count.get(name)` and `count(n)` in one file mean two things. The map could be
`uses`.

### 3. Note: labels of the drawings stay in the TypeScript comments (live too)

The sweep took labels such as "S 8", "PH, WP" and "P/.csv" out of the CSS. The same kind stays in
`lib/engine/status-words.ts`, `lib/editor/codemirror.ts:67`, `state/clock.ts:1`, `ui/controls/Live.tsx:33`,
`views/banners/EngineBanners.tsx`, `views/dialogs/DownloadDialog.tsx:25`, `views/dialogs/ResetDialog.tsx:1` and
`views/log/notes.ts:3`. SPEC uses these labels, so a reader can look them up; STYLE.md does not say whether they count as
provenance. Decide once, for both.

### 4. Note: two handlers return a promise without `void` (live too)

`views/toolbar/RunControls.tsx` (Save, `onClick={() => save()}`) and `views/output/GraphTab.tsx` (`exportPng(g)`) return
their promise to Preact, which ignores it; the other handlers now say `void`, as STYLE.md asks. `save` answers its own
failures, so nothing is lost.

## What was checked

- **Moves since the base, by reading:** each listener, timer and effect has its removal; the focus registry, the modal trap,
  the roving keys, the tabs' focus after a close, the banners' hand-over of the focus, and the matrix read's stale answers do
  what the old code did or what SPEC now says.
- **Moves since the base, by running:** a script outside the repository ran the old and the new plain functions on 30,000
  random inputs each: the log's line kinds, the walk from code to echoes, the pasted lines, number and cell formats, the
  file rows, names and tab labels, the `.csv` fields, the run's words, and what the editor does when a run rewrites its file.
  Every answer is the same (the last run's words have one new field, `line`).
- **The log drawn as it grows:** 4,000 random runs, streamed in random pieces and then ended, give the same parts as the
  finished text drawn at once.
- **Tests:** the timeout above has a test. No code was broken on purpose to see a test fail. The browser tests' difference was read in part: names,
  helpers, blank lines, and waits for an event in place of fixed sleeps. No weaker check was seen.
- **Comments:** every file a comment in this part names exists. SPEC sections 3, 4 and 8 agree with the code where read.

## Already known

Read after the findings were written: `docs/web-audit-log.md`, "Found and left", and `docs/icebox.md`. None of the four
notes is there. Of the log's own list, these belong to this part and are left as they are: Enter during another rename or in an
input method, the words of a rename that times out, the landing page's Copy losing the keyboard's place, the two font shifts,
the state names in `DownloadDialog.tsx`, the menu's label in `FileSwitcher.tsx`, and the untested reset of the echoes in
`run-parts.ts`.

## Not checked

- Nothing was run in a browser, and no project test was run.
- The rest of the browser tests' difference, and the engine folder.
