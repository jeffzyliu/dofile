# 3.6 Census of web/, repeated (head 5b4b1dab) against report 04 (145a557)

"Then" is report 04, or the same script re-run on an export of 145a557 where marked (r). 464 commits touch web/ between the two. Nothing in the repository was changed.

## How it was run
- cmt, css, dom, docs, lic: the scripts in docs/archive/web-audit-surveys/census/, unchanged.
- knip 6.58.0 (npx, scratch folder). Config adapted: added tools/, phone/, screenshots/, test/*.types.ts and screenshots.config.ts to entry and project. On 145a557 with the old config it reproduces report 04 exactly (20 exports, 15 types).
- fn.mjs adapted to resolve the `#app/`, `#views/`, ... imports. Its line-matching function lengths were wrong in both runs (short arrow functions ran on into the next block, including report 04's top entry `crashReason`), so lengths below come from a parser (@babel/parser) on both commits.
- Cycles: madge with a generated tsconfig holding the package.json import roots. Duplication: jscpd, min 8 lines and 60 tokens, on both commits.
- New small script for line, comment and test totals.

## 1. Baseline
Not run (no npm scripts allowed here), and no CI run exists for the head commit.

| | then | now | change |
|---|---|---|---|
| check, lint:strict | pass | not run | |
| npm test | 363 tests, 358 pass, 5 skipped, 58 s | not run | |
| test()/it() calls in test/, static (r) | 308 | 631 | +323 |
| test() calls in e2e/, static (r) | 218 | 243 | +25 |

Static counts miss tests generated in loops.

## 2. Unused code (knip), each grepped
| | then | now | change |
|---|---|---|---|
| unused files | 1 (false) | 1 (false) | 0 |
| unused dependencies | 0 | 0 | 0 |
| unlisted dependencies | 0 | 1 | +1 |
| unlisted binaries (uv, expected) | 1 | 1 | 0 |
| unused exports | 20 | 10 | -10 |
| unused exported types | 15 | 21 | +6 |

- Unused file: e2e/global-setup.ts, false positive (playwright.config.ts:14 names it).
- Unlisted: `@codemirror/commands`, imported at web/test/files-ui.test.ts:7, present only through `codemirror`.

Delete:
| file:line | what |
|---|---|
| web/e2e/seed.ts:69 | `showToast`: no spec imports it (specs and phone/ call the state's own) |
| web/src/app/types.ts:23 | `About` in the re-export list: everything imports it from engine/types.ts |
| web/src/app/controllers/engine.ts:478 | `Drop` in `export type { ... }`: used only in that file |

Only the `export` keyword is unneeded (used inside their file): src/app/lib/engine/status.ts:96 AFFILIATION; src/engine/snapshot.ts:234 unpackWasmSteps; e2e/seed.ts:11 EngineState; phone/agent.ts:6 Tap; src/app/controllers/file-turns.ts:145 Op.

Keep:
- e2e/fixtures.ts:41 keepFiles: web/CLAUDE.md tells specs that make their own context to call it (no spec imports it today).
- src/app/state/notices.ts:58-62 TOAST_* and toastMs: used by test/app-run.test.ts:443-447 through the joined `S`.
- src/engine/lazy-part.ts:32 PART_PENDING: one statement with PART_LANDED and PART_FAILED.
- src/engine/machine.ts Equal, RowsMatchEffects, AnswersMatchEvents, NoEventTwice, RowsOk, EventsOk, NoDuplicates (233-255): compile-time assertions. TicketedEvent:176 and EventOf:310 are used in the file.
- src/engine/types.ts LifecycleOps, JournalOps, ResultSet, Variable, MatrixAnswer, DescribeArgs, and snapshot.ts:104 AsmModule: used in their file; the first six mirror SPEC section 6.

Of report 04's inconclusive names (now, src, mb, About), only About is still reported.

## 3. Licences
| | then | now | change |
|---|---|---|---|
| direct dependencies | MIT; brotli-wasm Apache-2.0; pyodide MPL-2.0 | same | none |
| installed packages | 103 | 110 | +7 |
| MIT | 76 | 79 | +3 |
| Apache-2.0 | 12 | 12 | 0 |
| MPL-2.0 | 5 | 5 | 0 |
| MIT OR Apache-2.0 | 5 | 7 | +2 |
| ISC | 2 | 2 | 0 |
| BSD-3-Clause | 1 | 2 | +1 |
| BSD-2-Clause | 0 | 1 | +1 |
| CC0-1.0 | 1 | 1 | 0 |
| LGPL-3.0-or-later | 1 | 1 | 0 |

The LGPL one is still `@img/sharp-libvips-darwin-arm64` (dev only, not shipped). No GPL/AGPL, none unknown. New lock entries are MIT, MIT OR Apache-2.0, BSD-2 (dotenv) or BSD-3 (devtools-protocol).

## 4. Raw DOM and timing (src)
| matches | then | now | change |
|---|---|---|---|
| .focus( | 27 | 20 | -7 |
| .blur( | 2 | 2 | 0 |
| querySelector, getElementById, closest | 33 | 31 | -2 |
| setTimeout, setInterval | 20 | 24 | +4 |
| rAF, queueMicrotask | 8 | 7 | -1 |
| addEventListener / remove | 29 / 19 | 30 / 21 | +1 / +2 |
| useEffect, useLayoutEffect | 25 | 27 | +2 |
| effects with no dependency array | 2 | 2 | 0 |
| useRef | 42 | 35 | -7 |
| casts, ts-expect-error, biome-ignore | 5 | 8 | +3 |
| TODO, FIXME | 0 | 0 | 0 |
| files adding a listener and never removing | 5 | 4 | -1 |

- Casts: the new ones are two `as unknown as` (src/app/controllers/file-turns.ts:52 and :123) and a file-wide biome-ignore (src/engine/machine.ts:3). No `as any`.
- Effects with no array: views/log/LogView.tsx:174, views/log/follow.ts:69.
- Files with no remove: app/dev/keyboard-log.ts, main.tsx, site/commands.ts, site/site.ts (page-lifetime listeners).
- "Old step" hits are the same two false ones.

## 5. Comment weight
| src ts/tsx (r) | then | now | change |
|---|---|---|---|
| whole-line comment lines | 1810 | 2496 | +686 |
| share of all lines | 13.0% | 13.8% | +0.8 |
| files over 100 lines | 38 | 56 | +18 |
| file headers over 3 lines | 14 | 3 | -11 |
| longest header | 18 | 30 | +12 |

- Headers over 3 lines: app/controllers/file-turns.ts (30), app/lib/log/classify.ts (12), app/dev/keyboard-log.ts (7). STYLE.md:10 asks for 1-3.
- Most comment lines: client.ts 139/833, documents.ts 99/559, machine.ts 85/649, types.ts 85/343, lazy-part.ts 81/292.
- Header churn: most 3-line headers now changed in 0-3 of the file's commits (then often most of them). Many files are new or moved, so the histories are short and not comparable.

## 6. Size and shape
| (r) | then | now | change |
|---|---|---|---|
| src ts/tsx files | 86 | 148 | +62 |
| src ts/tsx lines | 13919 | 18046 | +4127 (+30%) |
| src files over 300 / over 500 lines | 15 / 5 | 15 / 3 | 0 / -2 |
| test lines | 12150 | 22948 | +10798 |
| test files over 300 / over 500 | 10 / 9 | 22 / 12 | +12 / +3 |
| e2e lines | 8591 | 10861 | +2270 |
| e2e files over 500 | 5 | 8 | +3 |
| scripts lines | 2052 | 2284 | +232 |
| phone, screenshots, tools lines | 0 | 1824 | new |
| named functions over 50 lines | 40 | 50 | +10 |
| named functions over 100 lines | 9 | 12 | +3 |
| most local imports in one file | 23 | 21 | -2 |
| most importers of one file | 37 (state.ts) | 50 (types.ts) | +13 |
| import cycles | 10 | 0 | -10 |

Files that grew (lines):
| file | then | now |
|---|---|---|
| e2e/editor.spec.ts | 2489 | 3058 |
| test/machine.test.ts | 1937 | 2142 |
| e2e/files.spec.ts | 1595 | 2029 |
| test/client.test.ts | 1065 | 1869 |
| test/files-ui.test.ts | 783 | 1707 |
| test/files.test.ts | 978 | 1304 |
| src/engine/client.ts | 697 | 832 |
| src/engine/store.ts | 379 | 458 |
| src/engine/machine.ts | 580 | 648 |

Shrank: engine/worker.ts 1038 to 325, engine/snapshot.ts 464 to 339. test/app.test.ts (2486) is split; the largest part, app-engine.test.ts, is 1437.

Longest functions:
| function | then | now |
|---|---|---|
| graphicsWorker (engine/worker-graphics.ts:47; a factory, counts its closures) | not a function | 355 |
| CommandLine (app/views/log/CommandLine.tsx:55) | 163 | 194 |
| uploadNow (app/controllers/file-upload.ts:41) | 82 | 174 |
| TreeRow (app/views/files/TreeRow.tsx:119) | 144 | 165 |
| runParts (app/views/log/run-parts.ts:118) | not present by this name | 164 |
| watchViewport (app/controllers/viewport.ts:68) | 127 | 146 |
| MenuHost (app/ui/controls/Menu.tsx:195) | 110 | 135 |
| start (engine/client.ts:615) | 96 | 135 |
| performer (app/controllers/engine.ts:273) | 116 | 132 |
| echoLines (app/views/log/align.ts:152) | 90 | 121 |
| download (engine/client.ts:317) | 90 | 113 |

## 7. Duplication
| | then | now | change |
|---|---|---|---|
| src clones (r) | 1 (CSS) | 2 (CSS, one TSX) | +1 |
| test + e2e clones (r) | 35 | 32 | -3 |
| duplicated lines (r) | 375 of 20739 (1.81%) | 349 of 33791 (1.03%) | -0.78 points |

Report 04 had 28 clones and 323 lines on the same lines; the jscpd version differs, so compare the (r) column only.
- New: src/app/views/toolbar/index.tsx 32-39 and 50-57 (the two menu lists end alike). The CSS one is still the two theme blocks in tokens.css.
- Largest in tests: engine.test.ts 560-577 and 594-610; engine.test.ts 414-430 and files.test.ts 765-780; editor.spec.ts 347-362 and 473-487.

## 8. CSS
| classes (unreferenced) | then | now | change |
|---|---|---|---|
| ui.css | 153 (4) | 150 (3) | -1 unreferenced |
| app.css | 148 (7) | 150 (7) | 0 |
| site.css | 46 (0) | 46 (0) | 0 |
| tokens.css properties (never used) | 63 (0) | 61 (0) | 0 |

All 10 are false positives: i-plus, i-split, i-unsplit are built by ui/controls/Icon.tsx:21; csv-c3 by lib/editor/codemirror.ts:65; the cm-* ones are CodeMirror's. file-ico is gone. Line counts: app.css 1275 to 1272, ui.css 1772 to 1752.

## 9. Stale docs
| suspect paths | then (r) | now |
|---|---|---|
| web/CLAUDE.md | 3 | 2 |
| web/README.md | 10 | 9 |
| docs/test-map.md | 6 | 8 |

- All are build output, generated or upstream files (test-map's two new ones are manifest.json and stage.json) or the removed scripts it says were removed. No stale path or npm script name.
- Also checked STYLE.md, SPEC.md, the two web data-flow documents: nothing stale (STYLE.md:121 names engine/tab.ts as what not to use; SPEC's P/... are design references).
- Report 04's stale narrative about poc.spec.ts is gone, as are poc.spec.ts and step2.spec.ts.

## 10. Churn, last 6 weeks
| | then | now |
|---|---|---|
| commits touching web/ | 251 | 539 |

Since 145a557, current paths only (history before a move is not followed):
- src: engine/worker.ts 45, engine/client.ts 40, engine/work-mirror.ts 22, main.tsx 21, engine/lazy-part.ts 21
- test: client.test.ts 47, files-ui.test.ts 42, app-engine.test.ts 31, wiring.ts 29, save.test.ts 27
- e2e: editor.spec.ts 30, output.spec.ts 29, states.spec.ts 27, files.spec.ts 22, shell.spec.ts 21

## What stands out
Worse than before:
- One undeclared dependency (`@codemirror/commands`).
- src is 30% larger; the large test and e2e files are larger still (editor.spec.ts over 3000 lines).
- More long functions; uploadNow about doubled.
- One new TSX clone, three more casts or suppressions, four more timers, a 30-line header, more unused exported types (mostly harmless).

Better: no import cycles (was 10, and test/cycles.test.ts holds it), unused exports halved, short headers, fewer focus calls and refs, less duplication in tests.

## Not measured, or weak
- check, lint, test, build, snapshot, e2e and check-* were not run: no pass/fail, run time, bundle or snapshot sizes.
- Licences: the darwin install only.
- "Unused" rests on knip plus grep; dynamic access by name would be missed.
- Comment counts exclude trailing comments. dom, comment, cycle and function figures cover src only.
- Listener pairing is per file. CSS selectors reachable only at run time, and descendant rules, were not checked.
- Churn and header history are not followed across the moves.
