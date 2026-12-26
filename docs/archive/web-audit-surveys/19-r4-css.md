# R4: CSS by component. A map (session 7, task 5)

Code read: `main` at efb25ebd. `app.css` 1199 lines, `ui.css` 1692, `tokens.css` 181, `site.css` 412. Nothing in the repository changed.

## Recommendation

**Do not do R4 as its own job before the next UI work.** I found no bug that a re-sort would fix, and no unused class. The one drift risk (two phone widths) is now pinned by `web/test/breakpoints.test.ts`. `app.css` is also less scattered than the proposal implied: by my grouping, about 310 lines would move to make each area one block (the proposal said about 1,300 for both sheets).

At the start of the UI work: do R4-1 (below) if you want the breakpoint stated once, and sort a component's rules when that work touches them. Do R4-2 only if the UI work restyles broadly. The one thing worth deciding now is R4-0 (are the design mockups still alive?), because it gates most of the cleanup in `ui.css`.

## 1. Census

The script still exists: `docs/archive/web-audit-surveys/census/css.mjs` (run from `web/`; it only prints).

| Sheet | Classes | It reports unreferenced | Verdict |
|---|---|---|---|
| ui.css | 150 | 3: i-plus, i-split, i-unsplit | live: built as `i-${name}` (ui/controls/Icon.tsx:19) |
| app.css | 150 | 7: cm-cursor, cm-lineNumbers, cm-gutterElement, cm-activeLineGutter, cm-selectionBackground, cm-selectionLayer, csv-c3 | live: CodeMirror's own, and `csv-c${i}` (lib/editor/codemirror.ts:61) |

**No class is dead.** All 14 icon names are used. But the census counts the design mockups and tests as users. Looking only at what ships:

**Mockup-only rules in ui.css: 38 rules, 175 lines** (they ship to visitors; only `docs/design/` uses them):

| Lines | Rules |
|---|---|
| 194-204, 233-236, 265-267, 427-430, 564-566, 1364-1366, 1682-1685 | the `.hover` and `.focus` still drawings |
| 647-687, 1660-1665 | `.code` line states: `.ln.sel/.run/.err/.warn`, `.lint`, `.code .caret` (`.code`, `.ln`, `.n` themselves are live on the landing page) |
| 704-707, 765-783 | `.warnword`, `.log .runwarn` |
| 1192-1235 | `.help` (the page shows help as log text; no `.help` element) |
| 1237-1241 | `.scrim` (the page uses `::backdrop`) |
| 1283-1305 | `.sheet` (a copy of the phone dialog rules at 1306-1329) |

Also `.focusrow` inside the `:is()` lists at 522, 1129-1155 (app.css and ui.css).

Side finding: `mockups/panels.html` and `states.html` use `.sheet` as their own page grid, so ui.css's `.sheet` rules also apply to it. Only `system/index.html` uses `.dialog.sheet` as meant. (Read, not rendered.)

**Trap for any later deletion:** `.log .echo/.err/.hint/.note` look mockup-only to a grep but are live: `class={p.kind}` (views/log/LogParts.tsx:131). Likewise `.banner.error/.warn` (ui/controls/Live.tsx:36).

## 2. Map: app.css

Paths are under `web/src/app/`. "App" is `views/App.tsx`.

| Lines | What | Used by |
|---|---|---|
| 1-15 | color-scheme, `[hidden]` | whole page |
| 16-50 | page shell, keyboard height, iOS 16 px inputs (phone query) | App, controllers/viewport.ts |
| 52-69 | toolbar, run controls hidden or narrow | views/toolbar |
| 71-121 | main grid, pane body, log body, banners, editor host | App, views/log, views/editor, views/banners |
| 122-129 | pane radius, editor focus ring | ui/Pane, views/editor |
| 131-171 | Files fold button | views/editor/FilesToggle |
| 172-185 | focus rings | **shared:** files, log, CommandLine |
| 186-199 | narrow desktop (1199.98) | App, files, FilesToggle |
| 201-232 | phone grid | App |
| 234-240 | editor slot | views/editor |
| 241-245 | toast with keyboard | ui/Live |
| 247-262 | key hints off on phone | ui/Icon (Key), ui/Menu |
| 264-271 | dark graph card | **shared:** ui/GraphCard, log/LogParts |
| 273-299 | scroll boxes and notes | **shared:** output/DataTab, output/ResultsTab, views/dta |
| 301-349 | Data tab: subhead, links, filter, grid cells | output/DataTab |
| 351-373 | graph foot, thumbnails | output/GraphTab, ui/GraphCard |
| 375-458 | full-size graph (with phone query 430-458) | views/full-size |
| 460-489 | .dta view | views/dta |
| 491-512 | 44 px targets (coarse pointer) | **shared:** ResultsTab, ui/VarTable, DataTab, dta |
| 514-530 | forced colors | **shared:** GraphCard, DataTab, ResultsTab |
| 532-615 | file list, rename, links, drop | views/files |
| 616-622 | editor tabs | editor/EditorTabs |
| 624-653 | file bar | editor/FileBar, views/dta (649-653), ui/CommandBar |
| 654-687 | phone file switcher | toolbar/FileSwitcher |
| 688-708 | forced colors | **shared:** files, FileBar |
| 710-787 | CodeMirror | views/editor, lib/editor/codemirror.ts |
| 788-816 | CSV and .log colouring | lib/editor/codemirror.ts |
| 817-826 | empty editor | views/editor |
| 828-866 | log buttons and marks | log/LogParts, **shared** .jump with phone-strip |
| 867-894 | find bar | log/LogView |
| 895-909 | banner art | log/LogView |
| 911-917 | time in the Break pill | toolbar/RunControls |
| 919-978 | command line | log/CommandLine |
| 979-994 | status bar | views/status-bar |
| 996-1020 | "graphs loading" ring | ui/GraphsLoading |
| 1022-1072 | phone strip | views/phone-strip, file-actions, log-actions |
| 1073-1130 | log: inline graph, explanations, wrap, blocks | log/LogParts, log/LogView |
| 1131-1153 | tab bar and command line heights, toast placement | App, CommandLine, ui/Live |
| 1154-1159 | editor 16 px (phone query) | views/editor |
| 1160-1181 | forced colors | **shared:** editor, log marks |
| 1183-1199 | dialog rows and progress | dialogs/DownloadDialog |

Scattered areas (blocks of one area apart): editor (122-171, 234-240, 616-653, 710-826, 1154-1159), log (828-909, 919-978, 1073-1130), toolbar (52-69, 654-687, 911-917), phone shell (16-50, 186-232), toasts (241-245, 1131-1153). The area grouping is my judgment.

## 3. Map: ui.css

| Lines | What | Used by |
|---|---|---|
| 1-71 | element reset, focus ring, visually-hidden | everything; also the site pages |
| 73-139 | icons, dot | ui/Icon, ui/UnsavedDot; site uses theme, copy, check |
| 141-158 | toolbar, wordmark | views/toolbar |
| 159-270 | `.btn` and variants, toolbar sizing | **shared:** 13 files. Lines 217-222 put `.tab:hover` and `.files li:hover` inside the button block |
| 271-304 | labels, key chips | ui/Icon |
| 306-324 | theme button | views/toolbar, site pages |
| 326-380 | pane, pane head and title | **shared:** ui/Pane, App, editor, files, log |
| 346-368 | log head links by width | views/log, views/log-actions |
| 381-436 | tabs | ui/Tablist, editor/EditorTabs, output tabs |
| 437-470 | head links | **shared:** 7 files |
| 472-580 | file tree | views/files |
| 581-605 | 44 px targets | **shared:** files, ui/Menu, editor tabs |
| 606-625 | badge, drop zone, files foot | views/files |
| 627-707 | `.code`, syntax colours | site and mockups; `.k .s .c .m .num` also CodeMirror |
| 709-796 | log, log head | views/log; `.echo` also landing |
| 797-817 | command line | log/CommandLine |
| 819-859 | graph | output/GraphTab, ui/GraphCard |
| 861-889 | status bar | views/status-bar, phone-strip (`.rc-err`) |
| 891-920 | banner | ui/Live, ui/DismissibleBanner, views/banners |
| 922-958 | facts, filter, subhead | output/DataTab |
| 959-1006 | `.t` table | ui/VarTable |
| 1007-1043 | `.grid` | DataTab, ResultsTab |
| 1045-1190 | `.rs` results table | output/ResultsTab |
| 1192-1241 | help, scrim | mockups only |
| 1242-1282 | dialog | ui/Dialog |
| 1283-1329 | sheet and phone dialog | ui/Dialog (phone); `.sheet` mockups only |
| 1330-1345 | checkbox (`.check` is written twice) | dialogs/FileDialogs |
| 1347-1436 | menu | ui/Menu |
| 1438-1496 | phone top bar, pill, tab bar | views/toolbar, App |
| 1498-1566 | progress, stages, spinner | dialogs/DownloadDialog |
| 1568-1605 | toast | ui/Live |
| 1607-1622 | empty states | output tabs |
| 1624-1692 | forced colors for primitives | **shared:** icons, dots, progress, files, tables, toast, tabs, dialog, menu |

## 4. Shared rules

- **Primitives many components use:** `.btn` (13 files), `.spacer` (11), `.head-link` (7), `.note`, `.primary`, `.off`, `.visually-hidden` (5), `.pane-head`, `.pane-body`, `.quiet`, `.stop`, `.live` (4).
- **Selector lists spanning components:** app.css 172-185, 273-299, 491-512, 514-530, 688-708, 835-845, 1160-1181; ui.css 205-223, 581-605, 1626-1692.
- **Same selector in both sheets (17):** html, body, .toolbar, .pane, .pane-body, .graph-foot, .thumb, .thumb.on, .files li, .rs .row td, .rs .grp td, .rs .copy, .rs .fold, .rs .rowfold, .t .var, .log .head .art, .cmdline .field.
- **Same selector twice within app.css:** `:root[data-keyboard] .app[data-layout="phone"] .toasts` at 242 and 1144.

## 5. The phone breakpoint

`699.98px` is written 5 times: `main.tsx:45` (`matchMedia`), `app.css` 40, 430, 1155, `ui.css` 1306. `site.css:314` says `700px` (a separate page; at exactly 700 px the landing is "phone" and the editor is not). Besides, 24 selectors in app.css use `.app[data-layout="phone"]`, 7 view files use `isPhone`, and `e2e/` has its own `700`.

Why: a media query cannot read a custom property, and `ui.css` is shared with design pages that run no script. For the three app.css queries I found no need: everything they style is inside `.app`. (Report 09 said the native `<dialog>` is outside `.app`; it is not: `DialogHost` renders inside it.)

**How to state it once, with what exists:** keep `matchMedia` in `main.tsx` as the only width, and write the four blocks under the attribute, wrapped in `:where()` so specificity does not change:

```css
:where([data-layout="phone"]) .viewer .vbody { ... }
```

- Move ui.css 1306-1329 to app.css (no HTML under `docs/design/` has a `<dialog>`, so the query never matched there).
- Set the attribute on `<html>` as well as `.app`: `controllers/clip.ts` appends a textarea to `body`, which the 16 px rule covers today.
- `breakpoints.test.ts` changes to "the styles have no phone width".

Not recommended: `@custom-media` through Lightning CSS (Vite has it). It leaves two statements (CSS and JS), and the design pages load `ui.css` raw. (A guess that it would work at all; not tried.)

Leaving it as it is costs nothing now: the test fails on drift.

## 6. Layout: a sheet per component, or sections

| | A sheet per component | Sections in the present files (or app.css split by area, imported in `main.tsx`) |
|---|---|---|
| Finding a view's styles | best | good, with one section per area |
| Cascade order | follows the module import graph; an import change can flip a rule | stays visible in one file or one import list |
| Shared rules (section 4) | still need a shared sheet; the cross-component lists must be split and repeated, or stay shared | stay where they are |
| Design and site pages | ui.css must stay whole for them | no change |
| Size | about 12 ui controls and 13 view folders; many sheets would be under 30 lines | about 310 lines move |

**Choose sections.** If `app.css` (1199 lines) feels too long to work in, split it by area (shell, editor, files, log, output) with the imports listed in order in `main.tsx`. Keep `ui.css` as "shared primitives". SPEC lines 40-45 say where forced-colors rules live, so a re-sort updates them.

## 7. Screenshot baselines (N7)

**For a re-sort: yes, take them, but do not commit them.** The run exists (`npm run shots:baseline -- <commit>`, then `npm run shots`): 81 shots, Chromium and the iPhone profile, threshold 0, about 1.5 min plus 1.3 min (README's figures). The design checks in web/README (axe, tabwalk, contrast, fonts) do not compare layout.

Committed baselines: not worth it. They are per machine and OS, CI runs Linux, the next UI work changes most of them, and 81 binary images per platform would sit in history (size not measured). e2e geometry checks stay the CI guard.

**What the 81 shots do not see:** dark theme, forced colors, widths 700-1199, landscape, hover, scrollbars (hidden), the landing and commands pages (they load ui.css). So for a move, add one of:

- a scratch script comparing the sheets before and after: same rules with the same declarations, and a list of rule pairs whose order flipped with equal specificity and a shared property. It covers every state, including those above. Or
- more states in `shots.spec.ts`: dark, 1024 px, forced colors, the two site pages.

I would do the script (not written or tried).

Moving rules does not change pixels by intent, so a re-sort that passes both needs no phone.

## 8. Needs a real phone (listed, not planned)

`npm run phone` runs iOS Safari in a simulator and measures the toast, the strip and Break. These still need a device (`docs/phase2-plan.md` 116-118; audit log: "the try on a real phone moved to before the launch"):

1. Toast placement in its four cases (app.css 241-245, 1131-1153).
2. Safe-area insets: tab bar height (app.css 1134, ui.css 1468), dialog bottom padding (ui.css 1291, 1314).
3. The page does not scroll or bounce; with the keyboard open the command line sits on it (app.css 17-38).
4. No zoom on focusing a field (app.css 40-50, 1155-1159).
5. The phone strip at 393 and 320 px; 44 px targets by finger.
6. Menu height in landscape (ui.css 1380-1384).
7. Iceboxed: the open file's highlight paints over iOS Safari's scroll bar (suspect: `.files li` `position: relative`).

## 9. Items

| Item | What | Size | Risk | Needs |
|---|---|---|---|---|
| R4-0 | **Your decision:** are the mockups and component sheet in `docs/design/` still kept working? If frozen, ui.css can drop what only they use | none | - | - |
| R4-1 | Breakpoint once (section 5) | S | low | shots |
| R4-2 | Sort app.css into one section (or file) per area, move only; join the two toast rules; update headers and SPEC 40-45 | M | medium (order can flip a winner) | shots and the order script; when no other UI branch touches the sheets |
| R4-3 | Delete the mockup-only rules (175 lines) and the double `.check` | S | low | R4-0 |
| R4-4 | Bring each of the 17 two-sheet selectors to one place where it is app-only | S to M | medium | R4-0, R4-2 |

S: one small builder item. M: one item with a review of the order list. Phone toast arithmetic: no item (real device first).

## Verified and not

**Verified:** ran the census; ran `breakpoints.test.ts` (passes); read `app.css` and `ui.css` whole; counted class users with a script over TS, TSX, HTML and MJS files and checked the dynamic class names by hand; counted the breakpoint spellings, the 17 shared selectors and the 38 mockup-only rules with scripts.

**Not verified:** no page rendered, no e2e, shots or phone run (so no timing of mine). "Used by" in the maps comes from class names plus my reading; generic names (`.open`, `.on`, `.name`) I assigned by hand. `site.css` and `tokens.css` were not mapped. No HTML under `docs/design/` has a `<dialog>`. The 310 lines rests on my area grouping.
