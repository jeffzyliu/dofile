# How web/src is laid out: design note for phase 3 (item 3.0)

**Status (2026-12-25).** Decided by the maintainer: (a) exports, (b) state modules and (c) layout, each as its addendum at
the end says, and (d) file names: kebab-case for `.ts` files and folders, PascalCase for `.tsx`, `index.tsx` for a view
folder's entry. Where an addendum and the text above it differ, the addendum holds. Nothing is built yet; the order of the
work is "Building it", at the end.
Written 2026-11-24 on the code at 3dcf8f3: re-check paths, line numbers and counts before building. "You" is the
maintainer, "I" the writer. The scripts and copies behind "verified" were not kept.

Paths are relative to `web/` unless they start with `docs/`. "Verified" means I ran it here: Biome 2.6.6 (the pinned version, from the main checkout's `node_modules`) on scratch copies, or a survey script over the worktree's `src/`. Counts of top-level items cover the declarations and statements that start at column 0 (the formatter puts every top-level statement there).

## Summary of recommendations

**(a) Export placement.** Keep `export` inline on each declaration, and gather the exported declarations into one block. Put that block **at the end of the file** and check it with Biome's built-in `style/useExportsLast` (one line in `biome.json`). I tested the rule on 2.6.6: it also covers `export type` and `export interface`. Today 62 of 131 `src/` files fail it (48 of them in `app/`). The layout you suggested (exported consts, then exported functions, then internal helpers, near the top) is the close runner-up. It reads like a newspaper, but it has three costs. No Biome or ESLint rule checks it, so it needs a homemade ~30-line Node test. Private values that an export reads at load time must still come first (temporal dead zone, "TDZ"). And 82 files fail it today. Choose it instead if you want the interface on the first screen more than you want a built-in rule. I don't recommend an `export { ... }` list at either end: it splits every public declaration into two places, which costs locality for agents and for people.

**(b) State.** Keep signals at module level, since the page is a single instance and that is ordinary Preact. Reduce the shapes to two, chosen by who owns the state:
- **W:** read-only exports plus one `<module>Writer` object, when a controller owns the state. Merge `graphicsWriter` into `engineWriter`.
- **A:** private signals plus exported action functions, when the module owns its own state.

Also ban top-level `let` in `state/`, `ui/` and `views/`. A controller keeps its run-time data in **one** `let` record that its `connect...()` replaces. Effects that start at import time become explicit starts called from `main.tsx`. Today there are 43 module-level `let`s (36 in `app/`, in 16 files) and one `export let`. A closure factory, a class, or Preact's new `createModel` (signals-core 1.13 and later; 1.14.5 is installed) each makes the state explicit. But each one changes every import site and the e2e hook's `state`, and fixes no problem this code has today, so I don't recommend them for 3.0.

**(c) Layout.** Go layer-first, as you lean: `#app/{lib,state,controllers,ui,views,dev}` plus `types.ts` and `env.ts` at the root. The feature folders under `views/` are `editor`, `files`, `log`, `output` and `engine` (renamed from `states/`, which sat next to `state/`). Each pane is `index.tsx`, with local helpers beside it imported as `./x`. Imports go downward only, and features never import each other. I checked today's import lines against the mapped tree: every import obeys these rules except one (`log/LogParts.tsx` reads `cardTheme` from `output/GraphTab.tsx:52`; move it to `lib/`). Biome can enforce the rules with one `noRestrictedImports` override per layer. Make their `includes` **disjoint**: I verified that a later matching override replaces an earlier one's patterns rather than merging them. I also verified that the patterns match the written specifier, `#app/...` included. 87 of 106 files move.

**(d) Naming.** Folders and `.ts` files: lowercase kebab-case. `.tsx`: PascalCase after the main export. The exception is `index.tsx`, a feature's entry. Tests keep their names. Check it with `style/useFilenamingConvention`: kebab-case for `.ts`, and a PascalCase override for `.tsx` (verified: today it flags the 7 lowercase `.tsx` files and `main.tsx`). Renames this implies: `errormark`, `ranover` and `pasterun` become `error-mark`, `ran-over` and `paste-run`. The `banners.tsx` and `dialogs.tsx` files become `Banners.tsx`, `Dialogs.tsx`, `BannerSlot.tsx` and `DialogHost.tsx`. `states/` becomes `views/engine/`. Optional: `kblog` to `keyboard-log` and `cm` to `codemirror`.

**Order for 3.0.**
1. Named roots (already decided).
2. Folder moves, one PR per layer: pure `git mv` plus specifier rewrites, so `git log --follow` sees renames.
3. Renames.
4. Reordering for exports-last, in its own commits.
5. State shapes.

Never mix a move and a reorder in one commit.

---

## (a) Export placement

### Options
| | Form | Example |
|---|---|---|
| A1 | inline, anywhere (today) | `export function f` among internal items |
| A2 | inline, exported block first (your suggested layout) | imports; private state the exports read at load; exported types, consts, functions; internal helpers |
| A3 | inline, exported block last | imports; types, private state, helpers; exported types, consts, functions |
| A4 | one `export { a, b }` list at the bottom, no inline `export` | your habit |
| A5 | one `export { a, b }` list right after the imports | legal: export specifiers bind names, so order does not matter |

### Evidence: practice
- Google's JavaScript guide (§3.4.2.1) allows both forms ("You can apply the `export` keyword to a declaration, or use the `export {name};` syntax") and says "There is no prescribed ordering for exported and module-local symbols". Google's TypeScript guide does not compare the forms, and its examples use inline exports. It requires named exports, says "Only export symbols that are used outside of the module. Generally minimize the exported API surface", and forbids `export let` ("explicit getter functions" instead). Source: the two guides' pages, fetched.
- PEP 8 (Python) puts the interface **list at the top**: `__all__` goes "after the module docstring but before any import statements", and "modules should explicitly declare the names in their public API using the `__all__` attribute". That is precedent for "the interface in one block near the top", in another language. Source: peps.python.org, fetched.
- Preact signals-core, which this code uses, mixes the forms: most public items are exported inline, and a list at the end of `packages/core/src/index.ts` exports `computed, effect, batch, untracked, action, createModel, ...`. Source: the file on GitHub, fetched.
- From memory, unverified: the TypeScript compiler's sources (since 5.0's move to modules) and VS Code use inline exports interleaved with internal code. Clean Code's "stepdown rule" and "newspaper metaphor" put callers above callees, the high-level material first, which argues for A2.

### Evidence: tooling
- **Tree-shaking:** no difference. ESM exports are static in every form (from memory, unverified, but standard).
- **Go-to-definition, find references, rename:** from memory (unverified), TypeScript's language service follows an export specifier to its declaration, so A4 and A5 navigate as well as inline exports. With A4/A5 an edit by hand or by an agent touches two places.
- **Biome:** `style/useExportsLast` exists (since 2.0, off by default, severity info, no autofix). Verified on 2.6.6: it flags an `export` (including `export type` and `export interface`) that comes before any non-export statement, and a bare statement such as `sideEffect();` counts as non-export. Biome has **no** "exports first" rule. `performance/noBarrelFile` flags files made only of re-exports (not recommended, off here).
- **ESLint** (not used here): `import/exports-last` (the rule Biome's comes from) and `import/group-exports`. `perfectionist/sort-modules` can order functions, types and classes by an `export` modifier. It does **not** sort variable declarations: they "split the module into blocks that are sorted independently". So it cannot put exported consts first. Source: perfectionist.dev, fetched.

### Evidence: this code (a survey script)
- 131 files in `src/`. 40 have exports only, 27 have internal items then exports, 61 interleave the two, and 3 have no exports.
- Only two files use a list: `app/output/tabs.tsx:1-3` (re-exports) and `app/types.ts:22` (`export type {...}`).
- A3: `useExportsLast` fails **62** files (48 in `app/`), counted by running it on a copy of `src/`. Views already lean to A3: the 27 "internals, then exports" files are mostly `.tsx` files whose exported component comes last.
- A2: an "exports first" check fails **82** files (68 in `app/`).
- Interleaving is worst in the files people and agents read most. For example, `app/editor/documents.ts` (453 lines) has 21 exported and 25 internal top-level items in 10 alternating runs, `app/engine.ts` has 9 runs, and `engine/machine.ts` has 13.

### Locality versus a clear interface
- **Locality** is what inline `export` buys. The line that defines a name also says it is public, so a grep hit, a slice read with an offset, and a diff hunk all carry that fact. Adding, removing or renaming a public function is one hunk. With a list it is two hunks, far apart. An agent that edits by exact text must find and rewrite the list too. A missed list edit is usually caught (`tsc` fails the importer; a name listed but deleted fails), but it costs a round trip. A4 and A5 give this up.
- **Interface confusion** comes from interleaving, not from inline `export`. In A1 a reader has to scan the whole file, or run `grep -n '^export'`, to see what a module offers. On long inputs, language models use information in the middle worse than at the start or end ("performance is often highest when relevant information occurs at the beginning or end of the input context": Liu et al. 2023, *Lost in the Middle*, arXiv 2307.03172). That study is about question answering, not code, so it is weak and indirect evidence. But it points the same way: a surface scattered through the middle is the worst case, and a block at either end is not.
- **Both concerns are met by inline exports grouped into one block (A2 or A3).** All that is left to choose is which end of the file holds the block.

### Your suggested layout (A2), in detail
- **Load order.** Top-level `const`s are evaluated in order. An exported const that reads a private one while the module loads must come after it, or it hits the TDZ. The state modules do this on purpose (a private writable signal, then its read-only alias):
  - `state/notices.ts:9-17`
  - `state/layout.ts:13,19`
  - `theme.ts:11-12`
  - `output/view.ts:10-11`
  - `ui/focus-targets.ts:96`
  - `env.ts:14-33`, which reads the private `q`.

  TypeScript reports a direct use before the declaration (TS2448, from memory) and so does Biome's `noInvalidUseBeforeDeclaration` (recommended). So a wrong order fails the check rather than the page. A use inside a function body that runs later is fine. So the workable rule is: imports, then the private state the exports read at load, then the exported types, consts and functions, then the internal functions. Function declarations are hoisted, so an exported function can always come before the helpers it calls.
- **Mechanical check.** No built-in rule. Two ways:
  - (1) A Node test in `test/imports.test.ts` that reads each file's column-0 statements and fails when an `export` follows a non-exported function or class. It allows non-exported consts and lets before the block. About 30 lines, and it doesn't depend on line wrapping, so it meets `web/CLAUDE.md`'s rule for tests that read source text. The same reading is in `scratch/d1/order.mjs`.
  - (2) A Grit rule in `biome/architecture.grit`. I did not check whether Biome's Grit support can match the order of siblings.

  Either way, the check can't tell a private const that an export reads at load (allowed above the block) from a helper const that could go below. That stays a review judgment.
- (b)'s recommendation removes most of these load-order exceptions in `state/` only if the writer object comes first (shape W). Shape A still needs its private signals above.

### Recommendation: A3 (exports last, `useExportsLast` as an error)
I chose A3 over A2 for four reasons:
1. A built-in rule enforces it, with no code of ours.
2. Defining before use is how JavaScript evaluates, so there are no load-order exceptions. A2 needs an exception wherever an export reads private state at load.
3. Fewer files fail today: 62 against 82.
4. It matches your habit of exporting at the bottom while keeping locality.

What would flip it to A2: you want the interface on the first screen when the file opens. A3 puts it on the last screen, which the *Lost in the Middle* finding treats as equally good, and `G` or a `Read` of the last lines reaches it. Inside the block, use the order you proposed: exported types, then consts, then functions. Either way, add one line to `web/CLAUDE.md` for agents: `grep -n '^export' <file>` lists a module's surface with line numbers.

**Migration cost:** 62 files, moves only, no autofix (an agent can do it mechanically). Do it in its own commits **after** the folder moves, so renames stay pure. `tsc` and `noInvalidUseBeforeDeclaration` catch a const moved above something it reads.

---

## (b) The shape of the state modules

### What there is today
| Module | Shape | Lines |
|---|---|---|
| `state/engine.ts` | **two** writer objects (`engineWriter` {engine}, `graphicsWriter` {part}), both owned by `app/engine.ts`, with read-only aliases. Also `isolated`, a signal set once at load, and `engineBytes`, a plain const read from the DOM at load | 10-28 |
| `state/files.ts` | one writer, read-only aliases, a computed | 8-17 |
| `state/run.ts` | one writer (11-24). `runMoved` writes through `runWriter` from inside the state module: a second writer, kept there to avoid a cycle (comment 25-27). The graph pick and full-size view are private signals with functions (48-72) | 11-72 |
| `state/notices.ts` | no writer: private signals (9-12, 16), read-only aliases, function writers. Two module `let`s and timers | 9-88 |
| `state/layout.ts` | three **writable** exported signals (`split` 11, `outputTab` 12, `wrap` 26), two private signals with setters (13-24), and functions that write the writable ones (28-41) | 11-41 |
| `state/saved.ts` | no signal: a localStorage wrapper, with arrow properties (STYLE.md asks for methods) | 4-20 |
| `theme.ts` | private signal with a setter, plus a listener added at load (18) | 11-24 |
| `output/view.ts` | one private signal with a setter (`pickVar` 10-14), **eight writable exported signals** (16-50) | |
| `editor/documents.ts` | records, computeds, 5 module `let`s, 3 effects started at load (405-407) | |

Checks that depend on these shapes:
- Grit writer-name rules: `biome/architecture.grit:83-98` and `:130`.
- `test/signals.types.ts:15` pins the writable signals in `S` to `split | outputTab | wrap`.
- `app/hook-state.ts:16-30` builds `S`.
- `test/wiring.ts:304-324`: `resetState` resets only `S`'s writable signals, plus whatever `wire()` and `handlers.engineGone()` reach.

**Finding (not fixed, not tested):** `output/view.ts`'s eight writable signals (`filterText`, `focusVar`, `openCells`, `loadingRows`, `folds`, `copiedRow`, `openMatrices`, `dtaInfo`) are not in `S`. `hook-state.ts:26-27` takes only `pickedVar` and `pickVar`. So neither the type pin nor `resetState` covers them. A Node test that sets one could leak it into the next test. I did not check whether any test does.

### Module-level `let` (column 0): 43 in all
| Kind | Where (file:line) | Count |
|---|---|---|
| A controller's wiring and run-time data | `app/engine.ts:71-77` (`wiring`, `machine`, `queue`, `stepping`, `dropped`, `runs`); `app/files.ts:29-34` (`store`, `storage`, `warned`, `seeding`); `app/run.ts:35-36` (`runs`, `current`); `app/files/turns.ts:78,99` (`target`, `inBody`); `app/graphs.ts:11` (`graphCount`) | 15 |
| State held for a view at module level | `app/editor/Editor.tsx:31-32` (`view`, `empty`); `app/files/FilesPane.tsx:23-24` (the file inputs); `app/log/CommandLine.tsx:26-27` (`recall`, `typed`); `app/log/find.ts:15` (**`export let findReturn`**); `app/files/rename.ts:29,56`; `app/files/upload.ts:68-69` (the clash question); `app/editor/documents.ts:87,110,156-157,374`; `app/ui/modal-trap.ts:22` | 18 |
| Timers and windows | `app/state/notices.ts:34,51`; `app/output/matrix.ts:86`; `app/editor/clock.ts:15` | 4 |
| The Worker's own (another thread, one per Worker) | `engine/worker.ts:25-30,39` | 7 |

The same "hanging" state also lives outside `let`:
- **Effects started at import:** `editor/clock.ts:16`, `editor/documents.ts:405-407`, `theme.ts:18`, `store.ts:7`.
- **Mutable containers at top level:** `output/dta.ts:7` (a Map), `ui/focus-targets.ts:31` (a Set), `files/turns.ts:69,87`.
- **An exported object whose methods are swapped:** `editor/commands.ts:19`; `Editor.tsx` replaces them on mount.

Signals in use (grep of `app/`): `effect(` 10, `untracked(` 5, `batch(` 4, no `action` or `createModel`. Packages: `@preact/signals-core` 1.14.5 and `@preact/signals`.

### Options
- **B1. Today's shapes, written down.** Three shapes: a writer object, function writers, writable exports. Cost: none. The objection stays: a reader has to learn which shape each module uses, and the hanging `let`s stay.
- **B2. Module singletons, two shapes by owner, one record per controller (recommended).**
  - Shape W: a controller owns the state, so there are read-only exports and one `<module>Writer`.
  - Shape A: the module owns its state, so there are private signals and exported actions.
  - No top-level `let` in `state/`, `ui/` or `views/`.
  - A controller keeps its run-time data in **one** `let` holding a record that its `connect...()` replaces. `engine.ts`'s `Wiring` (lines 64-70) is already most of that record; fold `machine`, `queue`, `stepping`, `dropped` and `runs` into it.
  - Effects started at import become `start...()` functions that `main.tsx` calls, in line with web/CLAUDE.md's "who constructs, who connects".
- **B3. A closure factory per module** (`export const notices = createNotices()`). Preact's guide advises extracting state into a function (`createAppState()`) because module-level signals "can make testing difficult" in larger apps (preactjs.com/guide/v10/signals, fetched). Every call site changes from `import { toast }` to `notices.toast`. A test's fresh instance is not what the views imported unless the instance is swapped (a context, or a module `let`, which brings back what B3 removes). `hookState`'s spreads and the Grit name rules have to be rewritten.
- **B4. `createModel`** (signals-core 1.13 and later; installed 1.14.5, `dist/signals-core.d.ts:145-154`). Its methods are wrapped as actions (batched and untracked), and its effects are captured and disposed. Costs: everything B3 costs, plus a young API (class methods were not wrapped until a fix in 1.14.5: preactjs/signals#983/#984, from search results), plus model signals that are writable unless typed `ReadonlySignal` by hand. Its gains (batching, disposal) are not a pain point today: four `batch(` calls, and a single page.
- **B5. A class with `#private` signals and getters.** Allowed in erasable TypeScript (no parameter properties). Same costs as B3. A method passed as a callback loses `this`.

### Recommendation: B2
1. **One writer per module.** Merge `graphicsWriter` into `engineWriter` (as `engineWriter.graphicsPart`). The Grit rule at `architecture.grit:83-88` then has one name. Keep `runMoved` in `state/run.ts` as the one documented exception (the cycle its comment gives still holds: `controllers/run.ts` imports `controllers/files.ts`), or let `controllers/file-ops.ts` own it if the cycle goes away.
2. **Shape A for self-owned state:** `notices`, layout's phone view and width, `theme`, the new `state/output.ts`, and `state/focus-targets.ts`. Under (a)'s A3 their private signals form the first block of the file: the explicit, visible place for state you asked for.
3. **The views' own writable signals** (`split`, `outputTab`, `wrap`, and output's eight) either get setters (shape A), or stay writable and **join `S`**, so that `signals.types.ts` and `resetState` cover them. The second is cheaper.
4. **`let` rule:** none at top level in `state/`, `ui/`, `views/` or `lib/`; at most one per controller. Check it by extending the existing "machine.ts has no variable at the top level" test (`test/imports.test.ts:220`) to those folders. View state moves into the component (`useRef`/`useState`) or into `state/` as a signal. `export let findReturn` (`log/find.ts:15`) becomes a signal or a getter, per Google's "no `export let`".
5. **Effects started at load** become `start...()` calls in `main.tsx`. Then importing a module in a Node test starts nothing.

**Migration cost:**
- The state modules are small (17-88 lines).
- The `let`s are 36 sites in 16 `app/` files. The careful ones:
  - `engine.ts`: Grit pins `queue = ` to `connectEngine` and `queue.push` to `enqueue` (`architecture.grit:100-137`), so those rules change with the record.
  - `documents.ts`'s view attachment (`surface`, `onView`, `viewDoc`).
  - `upload.ts`'s clash question.
- Leave `engine/worker.ts` alone: one Worker, one module, and it is not page state.

---

## (c) Layout: layer-first

### Options
- **C1. Layer-first** (your lean): `#app/lib`, `state`, `controllers`, `ui`, `views/<feature>`, `dev`.
- **C2. Feature-first:** `#app/features/<f>/{state,controllers,views}` plus a shared core. It keeps a feature in one folder, but this code's state is shared across features:
  - `state/notices.ts` is imported almost everywhere.
  - `editor/documents.ts` is imported by about 21 files in five folders (grep; the review counted 16 to 22 by pattern: approximate).
  - `states/predicates.ts` is imported by editor, log, output and the controllers.

  web/CLAUDE.md's rules are also stated per layer: views never reach the transport, a `.ts` file never imports a `.tsx`, a state module imports only signals. C2 would need those rules as globs inside every feature (`features/*/state/**`), and most state would still end up in the shared core.
- **C3. Today's hybrid:** controllers at the root, `state/`, `ui/`, and feature folders that mix views, controllers (`files/turns.ts`, `files/upload.ts`), state (`editor/documents.ts`, `output/view.ts`) and pure logic. Today there are 45 imports between the five feature folders, including `files -> editor` 9, `log -> editor` 9 and `editor -> files` 7 (survey of import lines, type-only included). This is the erosion you named.

**Recommendation: C1.**

### Proposed tree
```
src/app/
  types.ts  env.ts                   facts: any layer may import
  lib/          pure helpers and words: no signal, no state (paths, bytes, file-tree, engine-predicates, run-words, ...)
  state/        signals, one module per owner (engine, files, run, layout, notices, saved, theme, output, clock, focus-targets)
  controllers/  what main.tsx connects and what views call to change things (engine, run, files, start, documents, file-*, ...)
  ui/           shared components and hooks (Dialog, Menu, Tablist, Live, Icon, CommandBar, focus-hooks, keys, modal-trap)
  views/
    App.tsx  BannerSlot.tsx  DialogHost.tsx    composition: may import any feature
    editor/  index.tsx (the Editor pane), RunControls, StatusBar, PhoneStrip, Banners, status.ts, keys.ts
    files/   index.tsx (FilesPane), TreeRow, EditorTabs, FileBar, Dialogs, Banners, tree-state.ts, rename.ts, fold.ts, ...
    log/     index.tsx (LogView), CommandLine, LogActions, LogParts, ClearLogDialog, align.ts, find.ts, paste.ts, ...
    output/  index.tsx (the door: re-exports the tabs), DataTab, GraphTab, ResultsTab, DtaView, FullSize, VarTable, ...
    engine/  index.tsx (the door), DownloadDialog, ResetDialog, Banners, download-clock.ts
  dev/          only main.tsx loads it, under ?test or ?kblog (test-hook, hook-state, seeds, keyboard-log)
```

### Import rules (downward only)
| Layer | May import |
|---|---|
| `lib/` | types, env, `lib/`, `#stata/`, `#engine/` types and pure values (`engine-predicates.ts` reads the machine's groups, as `predicates.ts` does now) |
| `state/` | types, `lib/`, `state/`, the signals package (the rule in `test/imports.test.ts:313-319`, with `lib/` added in place of `paths.ts`) |
| `controllers/` | the above, `controllers/`, `#engine/` (types only from the transport, as today). Never `ui/`, `views/`, `dev/`, or a `.tsx` |
| `ui/` | the above (`CommandBar` calls `start.ts` and `clip.ts`; `DismissibleBanner` calls `notices`). Never `views/` or `dev/` |
| `views/<f>/` | the above and its own folder as `./x`. **Never another feature**, never `../` |
| `views/` root | any feature's `index.tsx` |
| `dev/` | anything; only `main.tsx` (dynamic import) and tests import it |

I checked the mapped tree against today's import lines, type-only imports included (by a script). Every import fits except `views/log/LogParts.tsx -> views/output/GraphTab.tsx` (`cardTheme`, `GraphTab.tsx:52`): move `cardTheme` to `lib/`. To get there, the map moves some files across features:
- `log/PhoneStrip.tsx` goes to `views/editor/`: it draws `status.ts`.
- `output/clip.ts` goes to `controllers/`: it writes notices, and `ui/CommandBar.tsx` uses it.
- `editor/cm.ts` and `editor/csv.ts` go to `lib/`: `documents.ts`, a controller, uses them.
- `ui/focus-targets.ts` goes to `state/`: it imports only signals, and `controllers/engine.ts` uses it.

### `index.tsx` and the local helpers
`views/<f>/index.tsx` holds the pane. It also re-exports the feature's other public pieces with `export { X } from "./X.tsx"`. That makes it the feature's **explicit interface list at folder level**, the thing you value in a bottom export list, while each file keeps inline exports. Inside the feature everything is `./helper`, so a view's local imports stay clean.
- Two features have no pane: `output/` (today's `tabs.tsx` already re-exports three tabs) and `engine/`. Their `index.tsx` is a re-export-only door. `noBarrelFile` would flag it if enabled, but it is off, and its concern (loading many modules) doesn't apply to a page that loads every view anyway (my inference).
- Spell the path out (`#app/views/files/index.tsx`). Node's ESM resolver does not resolve a folder to its `index` (from memory). I did not verify how Vite and TypeScript's `bundler` resolution treat a package `imports` target that is a folder.
- Today `.ts` imports spell `.ts` (Biome `useImportExtensions`, `biome.json:286`), while `.tsx` imports are extensionless (74 specifiers). Decide whether named roots spell `.tsx` too.

### How Biome enforces it
- **Overrides replace, they don't merge.** Verified: a file matched by `src/**/*.ts` (pattern A) and by a later `src/ui/**/*.ts` (pattern B) is checked against B only. That is why today's `ui/` overrides (`biome.json:153-190`) repeat the `app/**` patterns. Use **disjoint includes**, one `noRestrictedImports` override per layer folder, with the shared bans (`**/*.tsx` from `.ts`, `#site/**`, the transport) written in each. A Node test can keep them disjoint: no source file matches two `noRestrictedImports` overrides. Without it, adding an override silently drops an earlier one's patterns.
- **Patterns match the written specifier, and `#` roots work.** Verified: `"**/state/**"` and `"#app/controllers/**"` both flag `import ... from "#app/state/s.ts"` / `"#app/controllers/c.ts"`. With named roots the patterns become exact. For example, controllers: `["#app/ui/**", "#app/views/**", "#app/dev/**", "**/*.tsx", "#site/**"]`. A feature: `["../**", "#app/views/**", "#app/dev/**", "#engine/client*", "#engine/worker*", "#engine/machine*", "#site/**"]`. Banning `../` forces anything outside the folder through a root, and the root pattern then bans other features. I did not test `"../**"` itself; `"**/foo/**"` matched `"../foo/a.ts"`.
- The import-order groups (`biome.json` `assist`) shrink to `#app/lib/**`, `#app/state/**`, `#app/controllers/**`, `#app/ui/**`, `#app/views/**`, in place of today's list of file names.
- The rules Biome can't express stay as tests: transitive reach (`test/imports.test.ts:147`) and cycles (`test/cycles.test.ts:79`).

### Map of every file under `src/app` (106 files; 87 move)
| Today | Proposed | Note |
|---|---|---|
| app/App.tsx | views/App.tsx | composition root of the views |
| app/banners.tsx | views/BannerSlot.tsx | registry: composition; named after its export |
| app/dialogs.tsx | views/DialogHost.tsx | registry: composition; named after its export |
| app/bytes.ts | lib/bytes.ts | pure |
| app/engine.ts | controllers/engine.ts |  |
| app/env.ts | (same) | stays at the root: facts read once at load, any layer may import |
| app/files.ts | controllers/files.ts |  |
| app/graphs.ts | controllers/graphs.ts | graph numbering; writes runWriter |
| app/hook-state.ts | dev/hook-state.ts | loaded only under ?test (and by the tests) |
| app/kblog.ts | dev/keyboard-log.ts | loaded only under ?kblog; rename optional |
| app/paths.ts | lib/paths.ts | pure |
| app/run.ts | controllers/run.ts |  |
| app/sample-files.ts | controllers/sample-files.ts | generated; biome.json and make-sample.ts paths change |
| app/sample.ts | controllers/sample.ts |  |
| app/start.ts | controllers/start.ts |  |
| app/store.ts | controllers/store.ts | the page's store instance |
| app/test-hook.ts | dev/test-hook.ts |  |
| app/theme.ts | state/theme.ts | applyTheme (a DOM effect) may move to controllers/ |
| app/types.ts | (same) | stays at the root |
| app/viewport.ts | controllers/viewport.ts | main.tsx connects it |
| app/wakelock.ts | controllers/wakelock.ts | main.tsx connects it |
| app/editor/Editor.tsx | views/editor/index.tsx | the pane; re-exports RunControls, PhoneRun, StatusBar |
| app/editor/RunControls.tsx | views/editor/RunControls.tsx |  |
| app/editor/StatusBar.tsx | views/editor/StatusBar.tsx |  |
| app/editor/banners.tsx | views/editor/Banners.tsx | PascalCase .tsx |
| app/editor/clock.ts | state/clock.ts | `now` and its timer; read by editor and engine views |
| app/editor/cm.ts | lib/codemirror.ts | CodeMirror extensions, no app state; documents.ts and Editor.tsx use them; rename optional |
| app/editor/commands.ts | controllers/editor-commands.ts | the command object log/ and engine views call |
| app/editor/csv.ts | lib/csv.ts | pure tokenizer; lib/codemirror.ts uses it |
| app/editor/documents.ts | controllers/documents.ts | imported by about 21 files across features; split candidate (state/tabs.ts + controller) |
| app/editor/errormark.ts | lib/error-mark.ts | pure rule; used by documents and codemirror |
| app/editor/keys.ts | views/editor/keys.ts | used only by Editor.tsx |
| app/editor/ranover.ts | lib/ran-over.ts | pure; used by documents |
| app/editor/runnable.ts | controllers/runnable.ts | computed over documents; used by editor and engine views |
| app/editor/seeds.ts | dev/seeds.ts | test-only |
| app/editor/status.ts | views/editor/status.ts |  |
| app/editor/words.ts | lib/run-words.ts | used by log/ and states/ too; unique name in lib/ |
| app/files/EditorTabs.tsx | views/files/EditorTabs.tsx | could go to views/editor/ (it is the Editor pane's head) once close-focus.ts is shared |
| app/files/FileBar.tsx | views/files/FileBar.tsx |  |
| app/files/FilesPane.tsx | views/files/index.tsx | the pane; re-exports EditorTabs, FileSwitcher, FileBar, fold |
| app/files/TreeRow.tsx | views/files/TreeRow.tsx |  |
| app/files/banners.tsx | views/files/Banners.tsx |  |
| app/files/close-focus.ts | views/files/close-focus.ts |  |
| app/files/dialogs.tsx | views/files/Dialogs.tsx |  |
| app/files/drop.ts | views/files/drop.ts |  |
| app/files/fold.ts | views/files/fold.ts |  |
| app/files/intake.ts | views/files/intake.ts |  |
| app/files/open.ts | controllers/file-open.ts | every way to open a file; used by files.ts, sample.ts, Editor |
| app/files/ops.ts | controllers/file-ops.ts |  |
| app/files/rename.ts | views/files/rename.ts |  |
| app/files/save.ts | lib/save-as.ts | browser download helper; used by editor, log, output |
| app/files/sequential-promise-queue.ts | lib/sequential-promise-queue.ts |  |
| app/files/tree-state.ts | views/files/tree-state.ts |  |
| app/files/tree.ts | lib/file-tree.ts | pure; used by editor, output, files |
| app/files/turns.ts | controllers/file-turns.ts | Grit rules name this path |
| app/files/upload.ts | controllers/file-upload.ts | holds the clash question (askedClash, answerWith) |
| app/log/ClearLogDialog.tsx | views/log/ClearLogDialog.tsx |  |
| app/log/CommandLine.tsx | views/log/CommandLine.tsx |  |
| app/log/LogActions.tsx | views/log/LogActions.tsx |  |
| app/log/LogParts.tsx | views/log/LogParts.tsx | imports cardTheme from output/GraphTab: move cardTheme to lib/ or ui/ |
| app/log/LogView.tsx | views/log/index.tsx | the pane; re-exports CommandLine, LogActions |
| app/log/PhoneStrip.tsx | views/editor/PhoneStrip.tsx | draws status.ts's short form beside StatusBar |
| app/log/align.ts | views/log/align.ts |  |
| app/log/classify.ts | lib/log-classify.ts | used by editor/cm.ts too |
| app/log/find.ts | views/log/find.ts |  |
| app/log/follow.ts | views/log/follow.ts |  |
| app/log/notes.ts | views/log/notes.ts |  |
| app/log/paste.ts | views/log/paste.ts |  |
| app/log/pasterun.ts | views/log/paste-run.ts | kebab-case |
| app/log/run-parts.ts | views/log/run-parts.ts |  |
| app/output/DataTab.tsx | views/output/DataTab.tsx |  |
| app/output/DtaView.tsx | views/output/DtaView.tsx |  |
| app/output/FullSize.tsx | views/output/FullSize.tsx |  |
| app/output/GraphTab.tsx | views/output/GraphTab.tsx |  |
| app/output/ResultsTab.tsx | views/output/ResultsTab.tsx |  |
| app/output/VarTable.tsx | views/output/VarTable.tsx |  |
| app/output/clip.ts | controllers/clip.ts | copies and downloads, then says so (toast): used by ui/CommandBar.tsx and output/ |
| app/output/dta.ts | views/output/dta.ts |  |
| app/output/format.ts | lib/output-format.ts | pure; used by log/LogParts too |
| app/output/matrix.ts | views/output/matrix.ts |  |
| app/output/tabs.tsx | views/output/index.tsx | today a re-export-only file; becomes the door (no pane component of its own) |
| app/output/view.ts | state/output.ts | the Output tabs' own signals |
| app/state/engine.ts | (same) |  |
| app/state/files.ts | (same) |  |
| app/state/layout.ts | (same) |  |
| app/state/notices.ts | (same) |  |
| app/state/run.ts | (same) |  |
| app/state/saved.ts | (same) | not signals: could be lib/saved.ts |
| app/states/DownloadDialog.tsx | views/engine/DownloadDialog.tsx | `states/` renamed: it sat next to `state/` |
| app/states/ResetDialog.tsx | views/engine/ResetDialog.tsx |  |
| app/states/banners.tsx | views/engine/Banners.tsx |  |
| app/states/clock.ts | views/engine/download-clock.ts | a hook (useNow) for DownloadDialog only |
| app/states/predicates.ts | lib/engine-predicates.ts | the one app file besides controllers/engine.ts that imports machine values |
| app/states/words.ts | lib/engine-words.ts |  |
| app/ui/CommandBar.tsx | (same) |  |
| app/ui/Dialog.tsx | (same) |  |
| app/ui/DismissibleBanner.tsx | (same) |  |
| app/ui/Icon.tsx | (same) |  |
| app/ui/Live.tsx | (same) |  |
| app/ui/Menu.tsx | (same) |  |
| app/ui/Tablist.tsx | (same) |  |
| app/ui/element.ts | (same) |  |
| app/ui/focus-hooks.ts | (same) |  |
| app/ui/focus-targets.ts | state/focus-targets.ts | imports only the signals package; controllers/engine.ts imports it |
| app/ui/keys.ts | (same) |  |
| app/ui/modal-trap.ts | (same) |  |

### Migration cost
- 106 files, 87 moves.
- About 51 distinct `src/app` specifiers in 39 files (the review's narrower grep found 30 static `from` strings; treat as approximate) under `test/`, `e2e/`, `scripts/` and `screenshots/` (grep).
- 319 path mentions in docs and in web's `CLAUDE.md`, `STYLE.md` and `README.md` (15 docs outside `docs/archive/`), plus `docs/test-map.md`.
- Path regexes in `biome/architecture.grit` (for example `:38`, `:83-98`, `:203` and the turns, store and engine rules), in `test/imports.test.ts` (`LAYER` 128-135, 295, 307, 319), and `biome.json`'s overrides (86-300).

Named roots first make each move change only its importers' specifiers. Plan one PR per layer: lib+state, controllers, views, dev. Each is `git mv` plus specifier and doc edits, with no content change.

---

## (d) File and folder names

### Today (`src/`, 131 files)
- **`.tsx`:** 29 PascalCase components; 8 lowercase (`banners.tsx` x4, `dialogs.tsx` x2, `tabs.tsx`, `main.tsx`). Four PascalCase files have no export of that name (`FilesPane`, `LogParts`, `Live`, `Menu`). Biome's default `useFilenamingConvention` flags exactly these four (verified).
- **`.ts`:** lowercase. Multi-word names are mostly kebab-case (`close-focus`, `tree-state`, `run-parts`, `focus-hooks`, `modal-trap`, `hook-state`, `test-hook`, `sample-files`, `lazy-part`, `work-mirror`, `worker-boot`, ...), but three run the words together: `errormark`, `ranover`, `pasterun`. There are two abbreviations: `kblog` and `cm`.
- **Same name in several places:** 12 basenames: banners, clock, commands, dialogs, engine, files, keys, run, store, theme, types, words. Worst: `engine` (`app/engine.ts`, `app/state/engine.ts`, `src/engine/`); `files.ts` next to `files/`; `state/` next to `states/`.
- **No `index` files.** `output/tabs.tsx` is the only re-export file.
- **Tests:** flat `test/<subject>.test.ts`, `app-*.test.ts` for the controllers, `*.types.ts` checked by the compiler only, helpers without a suffix (`harness`, `wiring`, `state-all`, `node-worker`); `e2e/<area>.spec.ts`.

### Proposal
1. **Folders:** lowercase kebab-case. A layer is named for what it holds (`state`, `controllers`, `views`); a feature for its pane (`editor`, `files`, `log`, `output`, `engine`).
2. **`.ts`:** kebab-case, words separated.
3. **`.tsx`:** PascalCase, named after the main export. `index.tsx` is a feature's entry and its door. A file that holds several components is named for what they share (`Banners.tsx`, `Dialogs.tsx`).
4. **No two files with the same name in one flat layer** (`lib/`, `state/`, `controllers/`), so a bare name in a grep hit or a tab is unambiguous there. Across layers, the root in the import says which file it is (`#app/state/engine.ts` vs `#app/controllers/engine.ts`).
5. **Tests unchanged.** Rename a test only when it names a moved module (`app-engine.test.ts` can stay: "app" still means the page).

**Check:** `style/useFilenamingConvention` with `filenameCases: ["kebab-case"]`, plus an override on `src/**/*.tsx` with `["PascalCase"]`. Verified on 2.6.6: today that flags `app/banners.tsx`, `app/dialogs.tsx`, `editor/banners.tsx`, `files/banners.tsx`, `files/dialogs.tsx`, `output/tabs.tsx`, `states/banners.tsx`, and `main.tsx`. `main.tsx` and `index.tsx` need an exception: a `match` regex or a separate override (not tested). `.test` and `.spec` count as extensions, so test names pass (from the rule's documentation).

### Renames implied (beyond the moves in the map)
| Today | New |
|---|---|
| `editor/errormark.ts` | `lib/error-mark.ts` |
| `editor/ranover.ts` | `lib/ran-over.ts` |
| `log/pasterun.ts` | `views/log/paste-run.ts` |
| `banners.tsx`, `dialogs.tsx` (root registries) | `views/BannerSlot.tsx`, `views/DialogHost.tsx` |
| `editor/`, `files/`, `states/banners.tsx` | `views/<f>/Banners.tsx` |
| `files/dialogs.tsx` | `views/files/Dialogs.tsx` |
| `output/tabs.tsx` | `views/output/index.tsx` |
| `states/` | `views/engine/` |
| `editor/words.ts`, `states/words.ts`, `states/predicates.ts` | `lib/run-words.ts`, `lib/engine-words.ts`, `lib/engine-predicates.ts` (unique in `lib/`) |
| `files/tree.ts`, `files/save.ts`, `log/classify.ts`, `output/format.ts` | `lib/file-tree.ts`, `lib/save-as.ts`, `lib/log-classify.ts`, `lib/output-format.ts` |
| `output/view.ts` | `state/output.ts` |
| optional: `kblog.ts`, `editor/cm.ts` | `dev/keyboard-log.ts`, `lib/codemirror.ts` |

Before a rename, grep `biome/architecture.grit` and `test/imports.test.ts` (web/CLAUDE.md). Renames go in their own commits.

---

## Not verified
- How Vite and TypeScript (`moduleResolution: bundler`) resolve a package `imports` target that is a folder (`#app/views/files` to `index.tsx`); so the note says to spell the full path. Node's ESM behaviour is from memory.
- Whether a Grit rule in Biome can check the order of top-level siblings (the A2 check). I proposed a Node test instead.
- `"../**"` as a `noRestrictedImports` pattern, the negated form `"!#app/views/*/index.tsx"`, and a `match` regex for `useFilenamingConvention` (none tested).
- Practice claims marked "from memory": TypeScript and VS Code sources, the Clean Code stepdown rule, tree-shaking, TS2448, and go-to-definition through export lists.
- Whether the two tests that set `output/view.ts`'s signals (`test/app-matrix.test.ts:11`: `copiedRow`, `openMatrices`; `test/app-dta.test.ts:7`: `dtaInfo`) reset them themselves; `resetState` does not (finding in (b); the two importers found by the review).
- The mapping's placement of mixed files (`documents.ts`, `upload.ts`, `clip.ts`, `theme.ts`'s `applyTheme`, `EditorTabs.tsx`) is my judgment. It was checked only against import direction, not against how the code reads after the move.
- The import-direction check reads import lines with a regex, not the compiler. The counts of top-level items read column-0 lines.

## Sources
- Google JavaScript Style Guide, §3.4.2: https://google.github.io/styleguide/jsguide.html
- Google TypeScript Style Guide (Exports, Mutable exports, Export visibility): https://google.github.io/styleguide/tsguide.html
- PEP 8 (Module Level Dunder Names; Public and Internal Interfaces): https://peps.python.org/pep-0008/
- Biome `useExportsLast`: https://biomejs.dev/linter/rules/use-exports-last/
- Biome `useFilenamingConvention`: https://biomejs.dev/linter/rules/use-filenaming-convention/
- Biome `noBarrelFile`: https://biomejs.dev/linter/rules/no-barrel-file/
- Biome `noRestrictedImports`: https://biomejs.dev/linter/rules/no-restricted-imports/
- Biome configuration (overrides): https://biomejs.dev/reference/configuration/
- eslint-plugin-import `exports-last`: https://github.com/import-js/eslint-plugin-import/blob/main/docs/rules/exports-last.md
- perfectionist `sort-modules`: https://perfectionist.dev/rules/sort-modules
- Preact signals guide (Managing global app state, Models): https://preactjs.com/guide/v10/signals/
- Preact signals-core source: https://github.com/preactjs/signals/blob/main/packages/core/src/index.ts; createModel issue #983 and PR #984 (from search results)
- Liu et al. 2023, Lost in the Middle: https://arxiv.org/abs/2307.03172


---

## (a) addendum: exceptions (added 2026-11-24, after the maintainer's decision)

**Decided:** A3 (inline exports, the exported block last, `useExportsLast`) is the default. The maintainer's principle: "export last should never come at the cost of breaking cohesion and locality within that file. the logic should be clear, and the exports should be placed in a way that keep that clarity."

The test for each file: is it read top to bottom as a document, or looked up for what it offers?

1. **Exports last (A3), the default.** For files whose job is a service: a small public surface over private machinery (state modules, ui helpers, views, most controllers).
2. **Inline, interleaved exports for the whole file, as a marked exception.** When all three hold: its order follows a spec it mirrors; it is pure (no module state, nothing runs on import); most private helpers serve the export beside them. Mark the file at the top with `// biome-ignore-all lint/style/useExportsLast: <why>`, so the exception is explicit and greppable (checked on Biome 2.6.6: the marked file passes, an unmarked copy fails). **`src/engine/machine.ts` is this case** (the maintainer's "engine.ts"): pure, its tables mirror SPEC section 5, 48 exported and 27 internal items. It is not reordered, and a 48-name list would add a place to edit without making the interface clearer.
3. **An `export { ... }` list at the bottom.** For a file told as a story whose public surface is small next to its body: the list gives the interface in one place without reordering. The cost is two places to edit on an export change; cheap when the surface rarely changes, and `tsc` catches a missed edit. Candidate: `app/engine.ts` (the controller, 18 exports, written as a story: "two doors ... enqueue, then transition, then the signal, then perform"), if its order is kept; A3 also works.

Refactoring:
- `engine/machine.ts`: no reorder.
- `app/engine.ts`: no reorder; only (b)'s change (its loose `let`s folded into the one `Wiring` record).
- `editor/documents.ts`: its interleaving is accidental (tab records, computeds, five module `let`s, three effects at import, the view attachment), not a story: split it as (c) proposes (`state/tabs.ts` plus a controller), then A3 in each half.

When unsure, the principle decides: choose the placement that keeps the file's logic clear, and the review says why.


---

## (b) addendum: B2 decided, and why not B3/B4 (added 2026-11-24)

**Decided:** B2 (maintainer: "let's go with b2"), with two additions:
1. **A guard test** that lists every writable signal exported from `state/` and the views and fails when one is missing from `S`, so `resetState` cannot drift (today eight `output/view.ts` signals are missing: finding in (b)). About 20 lines.
2. **Lifecycle in functions:** a module with timers or effects (`notices`, `clock`, `documents`' effects) exposes `start...()`/`stop...()` and starts nothing on import.

**Why the gap between B2 and B3 is smaller than it looks.** An ES module is a closure that runs once: what it does not export is as private as a closure local. The real difference is how many instances exist and how they are reset.

**What a closure factory (B3) exposes**, e.g.:
```ts
function createNotices() {
  const list = signal<Notice[]>([]);     // private: closure locals
  let timer: number | undefined;
  return {
    list: computed(() => list.value),    // read-only view
    toast(msg: string) { /* ... */ },    // actions
    dismiss(id: number) { /* ... */ },
  };
}
export const notices = createNotices();
```
The same surface as B2's shape A (read-only signals plus actions), bundled in one object that can be made again.

| | B2 module singletons + rules | B3 closure factory | B4 `createModel` |
|---|---|---|---|
| Change from today | small: one of two shapes per module, the `let` rule | every call site (`notices.toast`); `hookState` spreads and Grit name rules rewritten | as B3, plus a new API |
| Private state | module, a visible block at the top | inside the factory | inside the model |
| Fresh instance per test | no: `resetState` and `S` (guarded by addition 1) | only if instances are passed in (context or props); otherwise tests share the exported one | as B3 |
| Effects and timers | explicit `start...()` from `main.tsx` | can live in the factory; disposal still someone's job | its real gain: batched actions, effects captured and disposed |
| Risk | low | churn | young (signals-core 1.13+; a class-method wrapping bug fixed only in 1.14.5); model signals writable unless typed `ReadonlySignal` |

**B3 only pays off with contexts**, and that is a large rewrite (counted at 3dcf8f3): 28 of 36 `.tsx` files import a state module (each becomes `useContext`, plus a provider tree in `main.tsx`; no context is used today); 23 `.ts` files, mostly controllers, which cannot `useContext` and would take their instances through `connect...()`; 12 test files. About 60 files, for fresh-per-test state and multiple instances, neither of which the app needs.

**When to revisit:** more than one instance of some state (per document, per session), server rendering, or test resets that keep costing. Then move only those modules to a factory behind a context (B3), one at a time, starting with the ones that have a lifecycle; shape A converts almost mechanically. B4 when it has matured and effect disposal becomes a real need.

---

## (c) addendum: what kind of architecture this is (added 2026-11-24)

**Importing controllers and state is not bad practice here.** Module singletons are a common way to share state (Zustand stores, Svelte stores, Preact's global-signals examples); the module system is the registry and ES modules guarantee one instance per page. Context is dependency injection, worth its cost for server rendering (module state leaks between requests on a server; the demo runs only in the browser), several instances, a subtree with a different instance, or test stand-ins without a reset. The pattern's known costs are hidden coupling and import cycles; the Biome import-direction rules, the Grit writer rules and #158's cycle fix are the guard.

**Import versus context is not the MVC/MVVM distinction.** That one is about the middle layer's role: in MVC a controller takes input and updates the model, and the view reads the model; in MVVM a view-model exposes state and commands shaped for one view, and the view binds to it. Either can be wired by import or by injection.

**This app is one-way data flow with stores** (Flux-like): views read signals; user actions call controller functions; controllers are the only writers of state, through the writer objects; signals carry the change back to the views. Signals bind like MVVM, but there is no view-model per view: closer to MVC with a reactive model. The layer names (`state/`, `controllers/`, `views/`) are best described as "unidirectional: views -> controllers -> state -> views".


---

## (c) addendum 2: imports, entries, view granularity, DtaView, ui/ and lib/ groups (added 2026-11-24)

Answers to the maintainer's review of (c). Resolution claims were tested (Node 26.10.0, TypeScript 7.0.2 with `moduleResolution: bundler`, Vite 8.3.6).

### 1. View folders: `index.tsx`, reached through one `#views/*` pattern
- One `package.json` line covers every view folder at any depth: `"#views/*": "./src/app/views/*/index.tsx"`. Tested: `"#views/output"` and `"#views/output/data-tab"` resolve in TypeScript (and Vite built the first). A new folder needs no new line; the map stays at about five lines written once (`#app/*`, `#views/*`, `#engine/*`, `#stata/*`, `#site/*`).
- The plain `#app/*` root cannot do it: TypeScript does not resolve a mapped folder to its index (`"#app/views/output"`: TS2307, tested).
- **A boundary for free:** `"#views/output/Graph.tsx"` does not resolve (TS2307, tested), so another folder's private files cannot be imported from outside it.
- Rules: views are imported from outside their folder only as `#views/...` (Biome bans `#app/views/**`); every view folder's entry is `index.tsx`; a Biome import group for `#views/**` sits before the file imports, so the extensionless folder imports read as their own block.
- Considered and rejected by the maintainer: an entry named after its folder (`output/Output.tsx`: the same name twice in two cases, a burden on renames and moves), a file with a same-named sibling folder (`DataTab.tsx` + `DataTab/`), and owner-prefixed helpers (`DataTab.filter.ts`). `index.tsx` is kept; its cost is many tabs and grep hits of the same name, accepted.

### 2. Extensions
- **Node ESM** (including running `.ts` directly, as the unit tests do): the full extension is required; no folder index, no guessing. Node cannot run `.tsx`, so only Vite and `tsc` read `.tsx` imports (why they are extensionless today).
- **TypeScript:** `bundler` resolution allows extensionless and folder index; `nodenext` requires extensions (historically `.js` for `.ts` files); `allowImportingTsExtensions` (set here) lets imports spell `.ts`/`.tsx`.
- **Vite and bundlers:** extensionless and folder index for relative paths. Browsers need full URLs, which the bundler produces.
- **Trend:** explicit extensions are becoming the norm (Node ESM, Deno, TypeScript run natively): unambiguous, and they work in every tool. Dropping them comes from CommonJS and bundlers.
- An `"imports"` pattern can append the extension (`"#state/*": "./src/app/state/*.ts"`, tested in Node and TypeScript), one file type per pattern; rejected by the maintainer to keep the map small and extensions visible.
- **Convention:** every import names its file with its extension (`./x.ts`, `./X.tsx`, `#app/state/notices.ts`), except folder imports through `#views/`. Biome's `useImportExtensions` extends to `.tsx` imports.

### 3. View granularity: the same rule at every depth
- A folder under `views/` is a boundary. Its `index.tsx` exports **one** component; nothing else in it is public. Files that only re-export (`output/tabs.tsx`, the "door" index files in the tree above) go away.
- A view gets its own folder once it has private helpers; otherwise it is a single file in its parent's folder:
  ```
  views/output/index.tsx           the Output pane (tabs), composes its children
  views/output/data-tab/index.tsx  DataTab + its helpers
  views/output/graph-tab/index.tsx GraphTab + FullSize, ...
  views/output/ResultsTab.tsx      no helpers: a single file
  ```
- Imports go downward only: a file imports its own folder (`./x.tsx`) and its **direct children's entries** (`#views/output/data-tab`); never a sibling folder or a parent; the lower layers (`state/`, `controllers/`, `ui/`, `lib/`) from anywhere. Data flows down as props; shared state is read from `state/`. What two siblings both need moves down a layer, never sideways.
- Checks: the `#views/*` pattern blocks private files; a Node test (about 30 lines) enforces "direct children only" and "only `views/` has `index.tsx`".

### 4. DtaView
Not in `editor/` or `output/`: it is the content of a `.dta` tab, which `App.tsx` mounts in the editor's slot. It becomes **`views/dta/index.tsx`**, composed by `App`. What it borrows from output moves down: `VarTable` to `ui/controls/`, `format.ts` to `lib/output/`, `dtaInfo` to `state/` (`state/output.ts` or its own module), `dta.ts` (reads the file through the engine) to `controllers/`. No view imports another.

### 5. Groups in `ui/` and `lib/`
- Two kinds of folder, visible in the tree: **a folder with `index.tsx` is a component boundary** (only in `views/`); **a folder without one is a group** (`ui/`, `lib/`): every file public, imported by its full path. The presence of an `index` tells the reader which kind it is.
- Group by what the files are about, never by kind of code (no `utils/`, `helpers/`, `hooks/`). Reuse the domain words of the other layers (`engine`, `files`, `log`, `output`, `editor`), so one concern lines up across layers: `state/files.ts`, `controllers/files.ts`, `lib/files/...`, `views/files/`.
- First pass (exact names settled when building):
  ```
  lib/
    editor/   codemirror.ts  csv.ts  error-mark.ts  ran-over.ts
    engine/   predicates.ts  status-words.ts
    run/      words.ts
    files/    paths.ts  tree.ts  save-as.ts  bytes.ts
    log/      classify.ts
    output/   format.ts  card-theme.ts
    async/    promise-queue.ts
  ui/
    focus/    hooks.ts  modal-trap.ts  keys.ts
    dom/      element.ts
    controls/ Dialog.tsx  Menu.tsx  Tablist.tsx  CommandBar.tsx  Icon.tsx  DismissibleBanner.tsx  Live.tsx  VarTable.tsx
  ```
- Names and paths together: the path carries the domain, so a file does not repeat it (`lib/files/tree.ts`, not `lib/file-tree.ts`); the file name says what it does and should read on its own in a tab or grep hit (a vague `words.ts` becomes specific where the path does not settle it). This replaces (d)'s "no two files with the same name in one flat layer": paths disambiguate, specific names keep tabs readable.
- When to group: past about 8 to 10 files, or when a folder clearly holds two or more concerns. `ui/` (13) and `lib/` (14) qualify; `state/` and `controllers/` stay flat for now.
- Biome's layer rules (`#app/lib/**`, `#app/ui/**`) are unchanged by groups.

The maintainer's guiding principle for (c) and (d): descriptive paths and file names together, so the tree itself gives context beyond the code.

---

## Building it (added 2026-12-25; built the same day: #196 to #203)

Pull requests into `audit/3-close`, in series, each reviewed in a fresh context. None changes what the page does.

| # | Pull request | Holds |
|---|---|---|
| 1 | Named roots | `package.json` `"imports"` (`#app/*`, `#engine/*`, `#stata/*`, `#site/*`); every import that leaves its folder uses them, and spells its extension; the Biome patterns follow |
| 2 | `lib/` and `state/` | the files of both layers at their final path and name |
| 3 | `controllers/` and `dev/` | the same |
| 4 | `ui/` and `views/` | the same, with the view folders of (c) addendum 2 (and their root, `#views/*`) and `cardTheme` moved to `lib/`; then `useFilenamingConvention` and one import rule per layer, as errors |
| 5 | Exports last | `useExportsLast` as an error, with the marked exceptions of (a)'s addendum |
| 6 | State modules | shapes W and A of (b), no loose top-level `let`, effects started from `main.tsx`, and the guard test that every writable signal is in `S` |
| 7 | The glossary | the words of `.claude/rules/web/naming.md` applied across `web/` and SPEC section 6 |

- **A file moves once, to its final path and name.** This replaces the separate rename step of the summary's order: two
  passes would rewrite every importer twice. A move's commit changes only paths, specifiers and the docs that name them,
  so `git log --follow` and `git blame -C` still work.
- **The map is re-made first,** from the code of the day: ten files under `src/app` changed after the note was written.
- **Checks for each:** `npm run check`, `lint:strict`, `npm test`, CI's browsers, and the screenshot run with no pixel
  changed. After 4 and after 7: `npm run phone`.
- **One merge to `main` after 4 and one after 7,** so that no long branch drifts from `main`.

### The views as built (pull request 4, 2026-12-25)

The map in (c) gave each feature folder an `index.tsx` that re-exports several components, which (c) addendum 2 then ruled
out: a folder's entry exports one component, and a view takes only its direct children. `App.tsx` took about 20 names from five
folders, so the views were cut by what `App.tsx` places, not by feature:

| Folder in `views/` | Its component | Was in |
|---|---|---|
| `toolbar/` | `Toolbar`: the desktop's bar or the phone's (`RunControls.tsx`, `FileSwitcher.tsx`) | `App.tsx`, `editor/`, `files/EditorTabs.tsx` |
| `files/` | `FilesPane` | `App.tsx`, `files/` |
| `file-actions/` | `FileActions`, in the Files pane's head and in the phone strip | `files/FilesPane.tsx`, `App.tsx` |
| `editor/` | `EditorPane` (`Editor.tsx`, `EditorTabs.tsx`, `FileBar.tsx`, `FilesToggle.tsx`) | `App.tsx`, `editor/`, `files/` |
| `dta/` | `DtaView` | `output/` |
| `log/` | `LogPane` | `App.tsx`, `log/` |
| `log-actions/` | `LogActions`, in the Log pane's head and in the phone strip | `log/`, `App.tsx` |
| `output/` | `OutputPanel`: one tab, Graph, Data or Results | `output/`, `App.tsx` |
| `full-size/` | `FullSize` | `output/` |
| `status-bar/`, `phone-strip/` | `StatusBar`, `PhoneStrip` | `editor/`, `log/` |
| `banners/`, `dialogs/` | `BannerSlot`, `DialogHost`, each with every view of its kind | the registries and the feature folders |

What two views need went down a layer: `controllers/` has `file-tree.ts`, `file-fold.ts`, `file-rename.ts`, `file-picker.ts`,
`close-focus.ts`, `log-find.ts`, `reset.ts` and `status-now.ts`; `lib/` has `engine/status.ts`, `output/card-theme.ts` and
`output/tabs.ts`; `ui/controls/` has `GraphCard`, `GraphsLoading`, `Pane`, `UnsavedDot` and `VarTable`. `App.tsx` keeps the
layout: the Output pane, the phone's two output views and its tab bar.
