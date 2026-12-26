# After the web audit: the redesigns

What became of the redesigns the full-web-code audit left for later (R1 to R6 of
`archive/web-audit-proposal.md`), and of its leftovers. Each open one was studied first; nothing here is built except where
a pull request is named. The studies are `archive/web-audit-surveys/` 17 to 20, read at efb25ebd, 2026-12-26.

The verdicts are recommendations until the maintainer agrees.

| | Redesign | Recommendation | Why |
|---|---|---|---|
| R1 | The lazy graphics part | done in the audit | #147, #151 |
| R2 | A ticket per run in the engine machine | drop | it fixes no case the engine still gets wrong |
| R3 | A DOM library for testing views | no | it misses faults the browsers catch, and saves under a minute of CI |
| R4 | CSS by component | with the later UI work, as sections by area | no fault to fix now; it would conflict with every UI branch |
| R6 | The e2e hook as a small surface | drop | most uses need the hook, and the compiler already checks them |

## Decisions for the maintainer

1. Agree to drop R2 and R6, and to add no DOM library.
2. **Are the mockups in `docs/design/` still kept working?** They load `web/src/styles/ui.css`, and 38 of its rules (175
   lines) serve only them. If they are frozen records, R4-3 deletes those rules. Recommended: freeze them; the PNGs beside
   them keep the look.

## If kept: the order

| # | Item | Size | When |
|---|---|---|---|
| 1 | The pull requests below | done | when the maintainer merges them |
| 2 | R4-1: the phone width stated once, through `data-layout` | S | first step of the later UI work |
| 3 | R4-2: `app.css` sorted into one section per area, rules moved and not changed | M | right after R4-1, only if the UI work restyles broadly, and while no other branch touches the sheets |
| 4 | R4-3: delete the rules only the mockups use | S | any time, if decision 2 is "frozen" |
| 5 | R4-4: the 17 selectors that are in both sheets, each brought to one | S to M | after R4-2 and R4-3 |
| - | Optional: `e2e/faults.ts`, one helper for the store faults that specs plant by hand | S | when a spec next needs one |

S is one small pull request; M is one with its own review.

## R2: a ticket per run

**Drop.** A run has no ticket of its own: its worker's covers it, and Break is one word of shared memory. The question was
whether a Break can hit the wrong run, or none.

- A model of the page, the worker and the shared word (143 states) has no wrong state.
- In Pyodide under Node: 3,000 random rounds with no wrong run, and 1,500 endless loops all stopped, the slowest in 101 ms.
- The ticket would not remove the 100 ms repeat of Break. That needs a patch to Pyodide (`icebox.md`, "Pyodide's interrupt
  buffer").
- It would change 21 cells of SPEC section 5 and 18 of the machine's 34 tests.

The study found one real fault, outside the engine: **a Break during one line of a multi-line paste let the later lines run**
when that line ended without an error. #230 fixes it.

Look at this again only if runs are ever queued inside the worker.

Seen in the code and not reproduced: Break's 5 s limit counts from the press, so a run that is still waiting behind a slow
operation, or storing its files, can be reset although it would have stopped.

## R3: a DOM library for testing views

**No.** The other half of R3, the focus targets, was built in the audit. The trial ran 38 scenarios on the dialog and the file
tree in three browsers, jsdom and happy-dom, then planted 18 bugs (no scenario
covered one of them, so it is left out).

| | Three browsers | jsdom | happy-dom | The Node tests today |
|---|---|---|---|---|
| Scenarios that pass, of 38 | 38 | 31, with shims | 30, with shims | - |
| Planted bugs caught, of 17 | 17 | 15 | 14 | 3 |

Neither library makes a modal block the page behind it, and happy-dom focuses hidden elements: focus is what these views get
wrong. At most 64 of the 219 e2e tests could move, which saves 25 to 53 s of jobs that take 493 to 631 s.

If a faster loop is wanted later, bundle a small page with one view and run it under Playwright. That adds no dependency.

## R4: CSS by component

**With the later UI work, not before.** The sheets have no dead class. Prefer sections by area (shell, editor, files, log,
output) in one import order over a sheet per component: with one per component, the cascade would follow the order of the
module imports, and the shared rules would still need a sheet. About 310 lines move.

- **The check:** the existing screenshot run (81 shots, about 3 minutes) before and after, not committed, and a script that
  lists the pairs of rules whose order flipped. The shots miss the dark theme, forced colors, 700 to 1199 px and landscape.
- **Needs a real phone,** so planned with the phone pass and not here: the toast's place, the safe areas, the keyboard and
  scrolling, zoom on focus, the strip at 320 px, a menu's height in landscape.

## R6: the e2e hook as a small surface

**Drop.** Twelve files in `e2e/` use the hook 303 times, and at least 202 of those need it: nothing on the page shows what
they read or set. A narrower surface would rename the same reads. `tsc` already refuses a misspelt member; the casts that hid
some of them from it go in #229.

## The audit's leftovers

The six at the end of `archive/web-audit-surveys/16-final-checks.md`:

| Leftover | Closed by |
|---|---|
| 1. The run commands in `Editor.tsx` | #228 |
| 2. The table from the engine's state to Run and Break | #228 |
| 3. `currentDir` and `rovingPath` writable from anywhere | #229 |
| 4. `.dofile` and `within` written twice | #229: a test holds the copies together |
| 5. `log/notes.ts` reads the log's words | #229: a test asks the real engine for those words |
| 6. Weak spots in `imports.test.ts` | #229 |

## Not planned here

**How paths should work** (full paths, the folder a do-file changes to). #222 is a stopgap, and the design is the
maintainer's to start.
