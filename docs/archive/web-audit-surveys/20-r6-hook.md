# R6: the e2e hook as a small named surface

Read at main efb25ebd. Nothing tracked was changed.

## Recommendation: drop R6

It buys little over today's checks, and nothing found needs it.

- **A rename or a changed shape is already a compile error.** `DofileHook` is inferred from `hookState()` and `tsc`
  covers `e2e/`. Tried: `state.noSuchSignal` and `store.noSuchMethod` give TS2339.
- **The churn it would prevent was small.** In the audit's commits (145a557..HEAD), a name changing under a spec's line
  happened twice, one line each (`output.spec.ts`, `files.spec.ts`). The other such changes were writes in `seed.ts`,
  already behind helpers. S1 made `tabs` and `dirty` derived and the reads kept their shape. (Method: net
  `state.<name>` changes per commit and file; a changed value shape under the same name is not counted.)
- **Its other gain is a rule that already holds:** all 12 raw signal writes are in `seed.ts`; no spec writes one.
- **It leaves both guards as they are.** `signals.types.ts` and `hook-state.test.ts` tests 2 and 3 are about the Node
  tests' `S` (who can write a signal; `resetState()` resets it), which R6 must keep. Only test 1 (every `state.<name>`
  in e2e exists) would go, and `tsc` already does that for typed reads.
- **Cost:** about 190 changed uses (below), and `phone/check.ts` can only be compile-checked without an iOS simulator.

Two small things are worth more, and neither is R6:

1. **The `any` casts on hook reads** (14 lines in `editor.spec.ts`: 221, 429, 462, 525, 553, 596, 603, 606, 630, 638,
   1715, 1756, 2257, 2749) switch the compile check off. Line 2257 expects 0 items with `t === "text"`: it would
   **pass with nothing tested** if that tag were renamed. Size: XS. (Guess: every cast can simply be removed.)
2. **Helpers for failing and holding a store method** (item B below). This is where the real repetition is.

## Counts

303 uses in 12 files of `web/e2e/`, by AST (aliases such as `const S = window.__dofile.state` followed), plus 17 waits for
the hook to exist. Script: `r6-count.mjs <web dir>`; grouping: `r6-group.mjs <web dir>` (both beside this file).
Read 143, call 121, store method replaced 24, signal written 12, subscribe 3.

The e2e specs reach 29 of `hookState()`'s 103 names. A plain `rg 'state\.<name>'` now finds 136 in 10 files
(`workspace.md` counted 179 in 12 before the audit's moves). The rule 9 files `seed-files.ts` and `seed-views.ts` were
never created.

Outside `e2e/`, also using the hook: `phone/check.ts` 29, `screenshots/shots.spec.ts` 3, `tools/measure-startup.ts` 3.

### By member and spec

```
member | editor | engine | files | fixtures | graphics | keyboard | output | sample | seed | shell | start-and-lock | states | total | ops
breakRun | 2 | 1 | . | . | 1 | . | . | . | . | . | . | . | 4 | call 4
documents.activate | . | . | . | . | . | . | . | . | 1 | . | . | . | 1 | call 1
documents.markDirty | . | . | . | . | . | . | . | . | 1 | . | . | . | 1 | call 1
documents.selectLines | . | . | . | . | . | . | . | . | 1 | . | . | . | 1 | call 1
documents.showTabs | . | . | . | . | . | . | . | . | 2 | . | 1 | . | 3 | call 2, read 1
drops | 3 | . | . | . | . | . | 1 | . | . | . | 2 | 4 | 10 | call 10
engine.cached | . | 1 | . | . | . | . | . | . | . | . | 2 | . | 3 | call 3
engine.download | . | . | . | . | . | . | . | . | . | . | 2 | . | 2 | call 2
engine.query | . | 1 | . | . | . | . | . | . | . | . | . | . | 1 | call 1
engine.startup | . | 1 | . | . | . | . | . | . | . | 1 | 1 | . | 3 | read 3
engine.worker | . | . | . | . | . | . | . | . | . | 1 | 5 | . | 6 | read 6
engineBytes | . | . | . | . | . | . | . | . | . | . | 1 | . | 1 | read 1
focusWanted | . | . | 1 | . | . | . | . | . | . | . | . | . | 1 | read 1
persisted | . | . | . | . | . | . | . | . | . | . | 1 | . | 1 | call 1
reset | . | 1 | . | . | . | . | . | . | . | . | 1 | . | 2 | call 2
run | 9 | 3 | . | 1 | 2 | . | 1 | 1 | . | 2 | 3 | 3 | 25 | call 25
selection | 3 | . | . | . | . | . | . | . | . | . | . | . | 3 | read 3
start | 4 | . | . | 1 | 2 | . | . | . | . | . | 4 | . | 11 | call 11
state.activeTab | 1 | . | 1 | . | . | . | . | 2 | . | . | . | . | 4 | read 4
state.addBanner | . | . | . | . | . | . | . | . | 1 | . | . | . | 1 | call 1
state.banners | 2 | 2 | . | . | . | . | . | . | . | . | . | . | 4 | read 4
state.closeDialog | . | . | . | . | . | . | . | . | 2 | . | . | . | 2 | call 2
state.data | . | . | . | . | . | . | 1 | . | . | . | . | 2 | 3 | read 3
state.dismiss | . | . | . | . | . | . | . | . | 1 | . | . | . | 1 | call 1
state.engine | . | 4 | . | . | 4 | . | . | . | 3 | 4 | 3 | . | 18 | read 15, write-signal 3
state.engineRuns | . | . | . | . | . | . | . | . | . | . | . | 1 | 1 | read 1
state.files | . | . | 1 | . | . | . | 1 | . | . | . | 1 | 1 | 4 | read 4
state.graphIndex | . | . | . | . | . | . | 1 | . | . | . | . | . | 1 | read 1
state.graphs | 2 | . | . | . | . | . | . | . | . | . | 1 | . | 3 | read 3
state.hasFiles | . | . | . | . | . | . | . | . | . | 2 | . | . | 2 | read 2
state.history | 10 | . | . | . | . | . | 4 | . | . | . | . | 2 | 16 | read 16
state.lastRun | 16 | . | . | . | . | . | . | . | . | . | . | 2 | 18 | read 18
state.log | 6 | 2 | . | . | . | . | 1 | . | . | . | . | . | 9 | read 7, subscribe 2
state.memory | . | . | . | . | . | . | . | . | 1 | . | . | . | 1 | write-signal 1
state.openDialog | . | . | . | . | . | . | . | . | 2 | . | . | . | 2 | call 2
state.persisted | . | . | . | . | . | . | . | . | 1 | . | . | . | 1 | write-signal 1
state.phoneView | . | . | 1 | . | . | . | . | . | . | . | . | . | 1 | read 1
state.results | . | . | . | . | . | . | . | . | . | . | . | 1 | 1 | read 1
state.runWriter.graphs | . | . | . | . | . | . | . | . | 2 | . | . | . | 2 | write-signal 2
state.runWriter.lastRun | . | . | . | . | . | . | . | . | 2 | . | . | . | 2 | write-signal 2
state.runWriter.log | . | . | . | . | . | . | . | . | 2 | . | . | . | 2 | write-signal 2
state.setSplit | . | . | . | . | . | . | . | . | 1 | . | . | . | 1 | call 1
state.setTheme | . | . | . | . | . | . | . | . | 1 | . | . | . | 1 | call 1
state.showFullSize | . | . | . | . | . | . | . | . | 2 | . | . | . | 2 | call 2
state.showOutputTab | . | . | . | . | . | . | 1 | . | 1 | . | . | . | 2 | call 2
state.showPhone | . | . | . | . | . | . | . | . | 2 | . | . | . | 2 | call 2
state.showToast | . | . | . | . | . | . | . | . | 1 | . | . | . | 1 | call 1
state.tabs | 25 | . | 3 | . | . | . | . | . | . | . | 1 | . | 29 | read 29
state.toast | . | . | . | . | . | . | 1 | . | 1 | . | . | 1 | 3 | subscribe 1, write-signal 1, read 1
store | 6 | . | 3 | . | . | . | . | . | . | . | . | . | 9 | read 7, patch 2
store.blocked | . | . | . | 1 | . | . | . | . | . | . | . | . | 1 | read 1
store.list | 4 | 1 | 4 | 1 | . | . | . | 1 | . | . | 2 | . | 13 | call 10, read 1, patch 2
store.read | 3 | . | . | 1 | 2 | . | . | 1 | . | . | . | . | 7 | call 7
store.realWrite | 4 | . | 2 | . | . | . | . | . | . | . | . | . | 6 | patch 3, read 3
store.remove | . | . | 1 | . | . | . | . | 2 | . | . | . | . | 3 | call 3
store.write | 16 | 1 | 10 | 1 | . | 1 | 2 | . | . | 1 | 5 | 5 | 42 | read 6, patch 15, call 21
store.zip | . | . | . | . | . | . | . | . | . | 2 | 1 | . | 3 | patch 2, call 1
ALL | 116 | 18 | 27 | 6 | 11 | 1 | 14 | 7 | 31 | 13 | 37 | 22 | 303
presence checks: 17
```

## What the tests want

| Group | Uses | Page or hook |
|---|---|---|
| 1. Drive the engine: `run`, `breakRun`, `start`, `reset` | 42 | Hook |
| 2. Put or read stored files: `store.write/read/list/remove/zip/blocked` | 43 | Hook (the tree shows names, not bytes) |
| 3. Fail or hold a store method (24 replacements in 11 tests, 3 specs) | 41 | Hook |
| 4. Record every value over time: streamed log, every toast | 3 | Hook |
| 5. Put the page in a state (31 in `seed.ts`, 1 in `output.spec.ts:179`) | 32 | Hook |
| 6a. The engine's state name | 7 | Page: `data-engine`, through `engineState(page)` |
| 6b. Tabs and their dot, active tab, phone view, graphs, files, toast | 45 | Page can, but not one for one |
| 6c. Last run, history, log counts, banners, data, results | 49 | Page shows only part |
| 7a. A failed start's `reason` and `detail` (and `message`) | 8 | Hook (only `message` is on the page) |
| 7b. `drops`, `engine.*`, selected lines, `focusWanted`, `engineRuns`, `engineBytes`, `persisted` | 33 | Hook |

So at least 202 of 303 need the hook; 101 could in part or whole look at the page.

Why 6b and 6c are not mechanical (judged by group, not checked site by site):
- The dot is `role="img"` "unsaved changes" on a desktop tab, and part of the file switcher's label on a phone. "Not
  dirty" becomes "no dot", which also passes when nothing is drawn.
- `lastRun`: the status bar and the run head show the return code and lines; "nothing ran" becomes "no run head", which
  is weaker. `history` is visible only by pressing Up.
- `state.files` lists every path; the tree does not draw a folded folder's rows (guess).
- `data` and `results` would need the test to switch panes.
- Guess: `engine.spec.ts:57` (state right after Break, in one `evaluate`) could read `data-engine` too, since a signal's
  effect runs at once.

## The surface, if it is wanted anyway

Type-checked: an adapter from today's hook to this interface compiles (`r6-tsc/surface.ts`). The one change of idea
from today: a spec reads through `now`, writes only through `seed`, and cannot reach a signal.

```ts
type Graphs = State["runWriter"]["graphs"]["value"];
type Memory = State["memory"]["value"];

export interface Surface {
  run: DofileHook["run"];
  breakRun(): void;
  start(): void;
  reset(): void;
  store: DofileHook["store"];
  engine: Pick<DofileHook["engine"], "cached" | "download" | "query" | "startup" | "worker">;
  engineBytes: number | null;
  now: {
    persisted(): boolean | null;
    engine(): EngineState;
    engineRuns(): number;
    lastRun(): LastRun | null;
    log(): readonly LogItem[];
    history(): readonly string[];
    data(): State["data"]["value"];
    results(): State["results"]["value"];
    tabs(): readonly EditorTab[];
    activeTab(): string | null;
    selection(): readonly [number, number] | null;
    focusWanted(): DofileHook["focusWanted"]["value"];
    banners(): readonly Banner[];
    toast(): string | null;
    filePaths(): string[];
    hasFiles(): boolean;
    graphs(): Graphs;
    graphIndex(): number | null;
    phoneView(): PhoneView;
    drops(): ReturnType<DofileHook["drops"]>;
  };
  onLog(listener: (items: readonly LogItem[]) => void): void;
  onToast(listener: (text: string | null) => void): void;
  seed: {
    engine(state: { s: EngineState["s"] } & Record<string, unknown>): void;
    dialog(dialog: Dialog | null): void;
    addBanner(banner: Banner): void;
    dismissBanner(banner: Banner): void;
    log(items: LogItem[]): void;
    graphs(graphs: Graphs): void;
    lastRun(run: LastRun | null): void;
    persisted(value: boolean | null): void;
    memory(value: Memory): void;
    toast(text: string | null): void;
    theme(theme: "light" | "dark"): void;
    split(on: boolean): void;
    outputTab(tab: Parameters<State["showOutputTab"]>[0]): void;
    phoneView(view: PhoneView): void;
    fullSize(): void;
    tabs(tabs: EditorTab[], active: string | null, lines?: number): void;
    markDirty(path: string): void;
    activate(path: string): void;
    selectLines(lines: [number, number] | null): void;
  };
}
```

`data()`, `results()`, `graphs()` and `memory` keep the signals' own types. `store` stays the real object, since group 3
replaces its methods.

## Conversion

| Item | What | Size |
|---|---|---|
| A. The surface | A new `app/dev` adapter; `test-hook.ts` gives it in place of `state`; rewrite 161 uses in 10 e2e files (31 of them in `seed.ts`) and 26 uses in `phone/`, `screenshots/`, `tools/`; `test-hook.test.ts`'s importer lists; drop test 1 of `hook-state.test.ts`; `web/CLAUDE.md`, `docs/test-map.md` | M: one builder and a reviewer (guess) |
| B. Store fault helpers (independent of A) | A new `e2e/faults.ts` (fail all writes, fail one, hold one before or after it runs, restore); replaces 24 replacements and 34 lines' worth of hook uses in `editor`, `files`, `shell`; drops the `realWrite` property the specs invent and most `store as any` | S. Not quite mechanical: the holds differ (before the write, after it, count only) |

For A, keep `hookState()` whole: it is the Node tests' `S` (515 `S.<name>` uses, 48 of its names, 15 files),
`resetState()` resets every writable signal in it found by shape, and `signals.types.ts` is typed from it. After A the
e2e hook no longer imports it, so it could move from `src/app/dev/hook-state.ts` into `test/state-all.ts`; that is
optional.

## Verified and not verified

Verified:
- The counts, by script; every `__dofile` line it did not record is an alias declaration, a type or a string.
- A misspelt `state` or `store` member fails `tsc`; the proposed interface fits today's types.
- Who imports `hookState`, what `resetState()` and the three `hook-state` tests do, and that `data-engine` is written by
  the hook module only.

Not verified:
- No e2e, `npm test` or `npm run check` was run.
- The page-or-hook call is by group, from reading the specs' lines and part of the views; no site was converted and run.
- Sizes are judgement. The churn count reads names only.
- `phone/`, `screenshots/` and `tools/` were counted, not read for what they want.
