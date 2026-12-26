# R3: testing Preact views in Node, without a browser (trial)

Code read: main at efb25ebd. Trial code: `.claude/scratch/session7/harness/trial/` (scratch, not project style).
Versions: Node 26.10.0, Preact 11.2.0, jsdom 31.3.0, happy-dom 21.0.4, @testing-library/preact 3.2.6, user-event 14.6.15,
Playwright's Chromium 158.0.8127.18, Firefox 159.0, WebKit 27.2.

## Answer: no

Do not add a DOM library. Both can run these views, and they catch most mistakes in the page's own focus code. But:

1. **They are wrong where Dialog needs a test.** Neither makes a modal modal. With `showModal()` replaced by `open = true`,
   no further scenario failed in either library; 10 of 38 failed in each of the three browsers. One scenario went green in both
   on code that browsers refuse (an answer that calls `focus()` while the dialog is still open).
2. **Little to win.** At most 64 of 219 e2e tests (29%) could be replaced. In CI they take 51 to 106 s of test time per
   browser, on 2 workers: about 25 to 53 s of jobs of 493 to 631 s, and the four jobs run side by side.
3. **The same steps run in real browsers with no new dependency.** The trial's page, bundled with the rolldown that Vite
   brings (about 0.1 s), ran all 38 scenarios in 15 s (Chromium), 8 s (Firefox), 15 s (WebKit). jsdom took 16 s, happy-dom
   2.4 to 2.9 s. The browsers caught 17 of 17 planted bugs, jsdom 15, happy-dom 14.

**What speaks for a harness:** the six nearest Node test files caught 3 of those 17 bugs, so it does see things `npm test`
does not. I did not run the e2e suite on the planted bugs, so I can't say it catches all 17.

**If a faster loop than e2e is wanted later,** take point 3 first (a small bundled page under Playwright). Take happy-dom only
for views with no modal and no focus on elements that may be hidden (banners' words, disabled states, toasts).

## Setup

- **TSX.** `npm test` is plain `node --test`: Node strips the types of `.ts` and resolves `#app/...` from package.json.
  `.tsx` fails with `ERR_UNKNOWN_FILE_EXTENSION`. A 19-line preload (`node --import ./trial/tsx.ts`) with
  `module.registerHooks` and rolldown's `transformSync` fixes it. No new package, but rolldown is Vite's dependency, not ours.
- **Rendering: Preact's own `render`,** then a wait for frames and the store (as `settle()` in e2e). `act` was not needed. Not
  @testing-library/preact: its `fireEvent` flushes effects at once (hiding the order these tests are about), and it adds 15
  packages. It does work with Preact 11 (one Dialog test, both libraries).
- **Keys and clicks: user-event** (test aid of the trial; 15 new packages, nearly all shared with testing-library). Neither library
  moves the focus on Tab or clicks a button on Enter; user-event imitates both. It knows nothing of modals.
- **Globals:** 44 lines copy the library's window to `globalThis` and set Vite's three defines.
- **Shims (13 lines, and one in the key helper) before the views work:** `getClientRects` (both: every focus target asks it whether it is drawn);
  `showModal`, `close`, `scrollIntoView` (jsdom has none); Esc turned into the dialog's `cancel` event (both). Each shim is our
  claim about browsers, which nothing then checks.
- **The whole `App` mounts too,** CodeMirror included: happy-dom as it is, jsdom with an error for the missing `ResizeObserver`.
  Banner focus hand-over (states 315) passed in both with the shims. Typing in CodeMirror worked in jsdom, not in happy-dom.

## The two views: 38 scenarios (18 Dialog; 20 tree, rename, menu, delete, new file)

All 38 pass in Chromium, Firefox and WebKit. Each names the e2e test it comes from, or "none", in `trial/scenarios.js`.

| | jsdom | happy-dom |
|---|---|---|
| pass, no shims | 10 | 25 |
| pass, with shims | 31 | 30 |
| time, three runs | 16.1 to 16.2 s | 2.4 to 2.9 s |

(jsdom is slow because its frames run at 60 Hz; the scenarios wait for about five frames a step.)

Wrong with the shims:

| Scenario | Browsers | jsdom | happy-dom |
|---|---|---|---|
| Dialog: 8 Tabs, and 8 Shift+Tabs, stay inside (2 scenarios) | stay | leave | leave |
| Dialog: `focus()` on a button behind it | refused | taken | taken |
| Dialog: click on a button behind it | nothing | clicks | clicks |
| Dialog: an answer that calls `focus()` before the dialog is gone | refused, opener gets it | taken | taken |
| Dialog: opener is `display:none` | editor gets the focus | right | **opener takes it** |
| Tree: ring after a key, none after a click | so | ring after both | ring after both |
| Menu: has a size, 4 px from its row | so | size 0 | size 0 |

Right in both: `data-autofocus`, Esc and hand-back (with the shims), opener gone or disabled, a second dialog, two clashes,
held Enter; every arrow, Home and End key, one tab stop, F2 and its selection, name in use, IME keys, late rows, draft's Esc,
focus after a delete. **The Tab trap is not testable here at all:** for a native `<dialog>` it is the browser's, not our code.

### Planted bugs (18, one at a time in the scratch copy)

| Caught by | Of 17 |
|---|---|
| Chromium, Firefox, WebKit | 17 each |
| jsdom | 15 (not: no `showModal()`; a dialog the browser closes is not opened again) |
| happy-dom | 14 (also not: the opener is not blurred before `showModal()`) |
| focus-targets, tree-focus, rename, files-ui, fold, imports tests | 3 |

The 18th (menu size) was caught by nothing, browsers included: no scenario covers it, so it is left out. jsdom caught the
missing blur only because my shim's `close()` hands the focus back.

## What each library does, without our code

`trial/probe.js`, the same function everywhere. Bold: no browser does this.

| | Browsers | jsdom | happy-dom |
|---|---|---|---|
| focus(): a display:none button takes it | false | false | **true** |
| focus(): a button in a [hidden] parent takes it | false | false | **true** |
| focus(): a visibility:hidden button takes it | false | **true** | **true** |
| focus(): a button in [inert] takes it | false | **true** | false |
| focus(): an li with no tabindex takes it | false | false | **true** |
| the focused input is removed: a blur event fires | Chromium true, Firefox false, WebKit false | false | false |
| the focused button turns disabled: activeElement a moment later | Chromium body, Firefox body, WebKit x | body | x |
| showModal exists | function | **undefined** | function |
| showModal() moves the focus to the first button | in1 | **missing** | **out** |
| with a modal open, focus() on a button behind it is refused | true | **missing** | **false** |
| close() gives the focus back to what had it before showModal() | out | **missing** | **in2** |
| matches(':modal') | true | **missing** | **false** |
| requestClose() fires cancel | 1 | **missing** | **missing** |
| getClientRects().length, a shown button | 1 | **0** | 1 |
| getClientRects().length, display:none | 0 | 0 | **1** |
| offsetParent, shown / display:none | BODY / null | **null / null** | **undefined / undefined** |
| offsetWidth of a 123px box | 123 | **0** | **0** |
| checkVisibility(), shown / display:none | true / false | **missing** | true / false |
| the @container rule applies | true | **false** | **false** |
| a nested rule applies | true | true | **false** |
| showPopover exists | function | **undefined** | **undefined** |
| scrollIntoView exists | function | **undefined** | function |
| the inert property reflects | true | **false** | true |

`:focus-visible` is a known selector in both, but matches after a click too. `Menu.tsx` tests for `showPopover`, so in both
libraries it runs its fallback, not the code that browsers run.

## Cost and licences

| | Packages (alone) | New in our lock file | On disk | Licences |
|---|---|---|---|---|
| jsdom | 29 | 29 | 21.9 MB | MIT; ISC (saxes), BSD-2, BSD-3, BlueOak-1.0.0, Apache-2.0 |
| happy-dom | 9 | 6 | 22.0 MB | MIT; BSD-2 (entities) |
| @testing-library/preact (with dom) | not alone | 15 | not alone | MIT; ISC, Apache-2.0 |
| user-event (with dom) | not alone | 15 (the same dom) | 1.4 MB + 2.7 MB for dom | MIT |

No GPL or AGPL in any of them (read from each package.json). saxes ships no licence file, only the field.

## How many e2e tests

**Rule.** Not possible: the test runs the engine, loads or reloads a page, uses the network, a second tab, the clipboard, a real
file picker, download or drop, or its point is geometry, CSS, a media query or text typed in CodeMirror; also the landing and
commands pages, which are not Preact. Complement: some assertions need only roles, text, attributes, state, the store or focus the
page's own code moves, and others need a browser (a modal's focus or Esc, a click's focus, what is drawn). Replace: all
assertions are of the first kind, with the shims.

| Spec | Tests | Replace | Complement | No |
|---|---|---|---|---|
| commands | 3 | 0 | 0 | 3 |
| editor | 47 | 8 | 11 | 28 |
| engine | 8 | 0 | 0 | 8 |
| files | 60 | 37 | 13 | 10 |
| fixtures | 4 | 0 | 0 | 4 |
| graphics | 10 | 0 | 0 | 10 |
| keyboard | 7 | 0 | 0 | 7 |
| landing | 20 | 0 | 0 | 20 |
| output | 10 | 4 | 3 | 3 |
| sample | 5 | 0 | 1 | 4 |
| shell | 15 | 0 | 6 | 9 |
| start-and-lock | 8 | 0 | 0 | 8 |
| states | 22 | 15 | 4 | 3 |
| **All** | **219** | **64 (29%)** | **38 (17%)** | **117 (53%)** |

- 219 is `test(` in the source; Playwright lists 225 per browser, as three are in loops (all "no").
- 64 is an upper bound: I tried the behaviour of nine of them, in part or whole, and judged the rest from their code.
- Replacing loses the four-browser run. WebKit alone keeps the focus on a button that turns disabled, for example.
- By title, 15 of the 64 already have a Node test of the same behaviour in the controllers (rename, files-ui, tree-focus).
- The 4 tests of `fixtures.spec.ts` need no browser and no DOM library either.
- CI times: run 51996118919 (efb25ebd). Sums for the 64: Chromium 51 s of 715, WebKit 106 of 959, Firefox 89 of 831,
  iPhone 86 of 871.
- The audit log's list of e2e-only behaviour is shorter now: the storage, store-failed and download-failed banners' focus is in
  states 400, and the clash asked again in files 1435.

## Seen on the way (not part of the question)

Leaving a rename by clicking **another row** renames the file, then moves the focus from the clicked row to the renamed one
(10 of 10 runs in each browser, in the trial's page, not the full one). A new file's draft leaves the focus where the click was.
Perhaps intended for neither; worth a look.

## Verified

- Both libraries and three browsers on the same 38 scenarios and the same probe; 18 planted bugs, source restored after (diffed).
- Package counts, sizes, licence fields, lock file growth; `.tsx` failing and the preload; run times.
- Test counts from the source and `playwright test --list`; times from CI's log.
- The repository is unchanged (git status clean). No server was started; the browsers are closed.

## Not verified

- The e2e suite itself was not run, nor against the planted bugs. The trial's page is not the whole page: the editor is a stand-in.
- The iPhone profile, a real iOS Safari and Windows. Whether the scenarios are stable in CI: one (rename left by a click) failed
  in 3 browser runs of 57 with everything running at once, and never alone.
- Most of the 64 and 38 (judged by reading; some complements by title and a search of the body).
- Type-checking or Biome on such tests.

## The classification

Line numbers in `web/e2e/<name>.spec.ts`.

Replace:
- editor (8): 498, 530, 804, 930, 1050, 1348, 1391, 2404
- files (37): 42, 310, 361, 410, 438, 468, 604, 688, 709, 737, 763, 783, 797, 810, 824, 846, 864, 885, 901, 931, 970, 1009, 1047, 1062, 1115, 1146, 1192, 1223, 1253, 1278, 1318, 1398, 1462, 1480, 1556, 1878, 1920
- output (4): 67, 164, 226, 244
- states (15): 77, 168, 254, 289, 303, 315, 348, 382, 400, 452, 486, 517, 547, 606, 799

Complement:
- editor (11): 230, 371, 423, 575, 611, 730, 887, 971, 1146, 1430, 2833
- files (13): 95, 241, 379, 492, 515, 641, 1089, 1352, 1413, 1435, 1496, 1790, 1897
- output (3): 116, 188, 257
- sample (1): 76
- shell (6): 17, 57, 435, 462, 499, 561
- states (4): 54, 112, 428, 829

The rest: no.

To run it again: `npm ci` in `harness/`, then `DOM=jsdom SHIM=1 node --import ./trial/tsx.ts --test trial/views.test.js`,
`node trial/browser.mjs`, `node trial/mutate.mjs` (about 11 minutes).
