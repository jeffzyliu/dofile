# CLAUDE.md (web/)

The web demo: the engine in Pyodide inside a Web Worker, and a Preact page on top of it. The root `CLAUDE.md` still
applies. Where to read:

- `web/README.md`: what each script and folder does, with times.
- `docs/phase2-plan.md`: the plan, its status and next steps (read it first when picking that work up).
- `docs/design/SPEC.md`: the build spec (section 5: the state machine; 6: the engine's types; 7: the file store; 8: the
  page state and URLs).
- `docs/web-engine-data-flow.md` (the engine code's data flow), `docs/web-page-flows.md` (the editor's focus, runs, open
  files, log links), `docs/pyodide-snapshot.md` (the snapshot), `docs/browser-engine.md` (gaps, the memory cap).

## Commands

Run from `web/` (`npm install` once). The scripts that need the dofile wheel rebuild it.

```bash
npm test                  # the engine in Pyodide under Node, the file store, the client, the controllers (~70 s)
npm run dev               # `stage`, then two dev servers, on the LAN too: the editor on 5173, the landing and commands pages on 5174
                          #   (prints a warning first when the snapshot is stale; `npm run snapshot` fixes it)
npm run e2e               # `e2e:prepare` (`stage`, the snapshot, `build:vite` for local), then Chromium, Firefox, WebKit, iPhone (`npx playwright install` once;
                          #   SNAPSHOT_QUALITY=5: the snapshot in seconds; E2E_PORT=4181: ports 4181/4182, not 4173/4174)
npm run build             # `stage`, then the editor into dist/app/ and the pages into dist/site/; needs DOFILE_URLS=production,
                          #   DOFILE_URLS=local (`npm run build:local`), or both DOFILE_SITE_URL and DOFILE_EDITOR_URL
npm run snapshot          # the Pyodide memory snapshot the page starts from; again after any engine change
npm run stage             # the wheel, then `public/` (wheels, Pyodide's runtime): the only writer of them; `vite` only reads
npm run check             # Biome (errors), then TypeScript
npm run format            # Biome: layout, import order, safe lint fixes
npm run lint:strict       # Biome as CI runs it: warnings fail too
```

The other scripts (the screenshot run, `phone` (the page in a real iOS Safari with its keyboard), `preview`, the `check-*` runs inside Pyodide, `test-counts`, the design checks,
`sample`): `web/README.md`.

## Rules

**What a tool checks is written only in the tool**, and its message says what to do: `biome.json` (imports by folder),
`biome/architecture.grit`, `test/imports.test.ts`, `test/cycles.test.ts` and `test/signals.types.ts`. Read them before moving
code between folders. Fix the code, not the rule, unless the rule itself has changed. They match identifiers by name, so grep them
before a rename: a rule for the old name would pass without checking anything.

- **Style: `.claude/rules/web/`** (`comments.md`, `code.md`, `naming.md` with the glossary, `ui-helpers.md`). Claude Code loads
  each one when it reads a file the rule covers; anyone else reads them first.
- **Biome** (pinned exactly): an error fails `npm run check` and a build, a warning fails CI. Run `npm run format` at the end of a
  task, not after every edit. A `// @ts-expect-error` covers one line: if Biome would split the statement under it, put a
  `// biome-ignore format:` line above.
- **State** has one module of signals per owner, in `src/app/state/`. Either a controller owns it (read-only exports and one
  `...Writer` object) or the module does (private signals and functions that write them). The open tabs are the exception:
  `controllers/documents.ts` keeps one record per tab, and a tab changes only through its functions. A type a view needs lives in `src/app/types.ts`.
- **Views.** What two views need goes down a layer (`ui/`, `controllers/`, `state/`, `lib/`), or `App.tsx` hands one view to
  another as a prop. Dialogs and banners go through the registries `views/dialogs/index.tsx` and `views/banners/index.tsx`. A
  phone piece sits next to its desktop counterpart, and components read `isPhone` rather than take a `phone` prop. Toolbar buttons
  share one height (`--control` in `tokens.css`), a pane head's controls another (`--control-sm`).
- **One state machine decides the engine's state: `src/engine/machine.ts`.** Nothing outside it does: no counter or flag in the
  transport (`client.ts`) or the controllers. A new failure path that needs a decision becomes an event. A view asks
  `lib/engine/predicates.ts` about a group of states, and a control that sends an event asks `accepts(state, type)`. To add a
  state, event or effect, change the machine's tables; the compiler and `test/machine.test.ts` say what else must follow. After a
  change to a cell, run `PRINT_SPEC_MATRIX=1 node --test test/machine.test.ts` and paste the tables into SPEC section 5.
- **Tickets.** The machine issues a `Ticket` for each request and each worker's start, and drops an answer whose ticket is not the
  state's. A worker keeps its ticket for life: its stages, runs, Break and crash answer under it, and a run has none of its own.
- **`src/engine/types.ts` and SPEC section 6** change together.
- **Test-only code is `src/app/dev/`**, loaded only with `?test` (`?kblog` for the keyboard log). A spec that needs the hook
  `window.__dofile` or `<html data-engine>` opens with `?test`; `?test=manual` starts no engine until the test calls `start()`, and
  the sample needs `?sample` too. Set up the page's state with the helpers in `e2e/seed.ts`, not a signal written in the spec.
  Only `dev/` writes the hook or `data-engine`, and a spec takes the hook's type from `e2e/hook.ts`.
  The store is blocked until the tab lock answers: wait for `!store.blocked` before a write.
- **e2e:** a context a test makes itself needs `keepFiles(context)`, a page `retryFirstGoto(page)`. They are in `e2e/fixtures.ts`, as
  are the helpers several specs share. To assert
  that a late focus or write did not happen, wait for the event it would follow, then `settle(page)`: it covers tasks, microtasks,
  effects and frames (and, with `{ store: true }`, the store's own order), not a timer over about 50 ms. A fixed sleep stays only
  where a run must go on (Break's loop) or where a run, dialog or download must not start.
- **Node unit tests** of the controllers are `test/app-*.test.ts`, on `test/wiring.ts`; each file starts from `resetState()`. A test
  that reads source text must not depend on how a line is wrapped.
- **Every dev HTTP server listens on all interfaces** (phones on the LAN): `--host` or `--ip 0.0.0.0`, a new one too.
- **The snapshot is the page's only start; there is no fallback.** `?snapshot=0` is a developer's diagnostic, and nothing the page
  shows names it. A missing or stale snapshot makes the engine `failed`, with a plain message for the visitor and the cause in the
  console. Run `npm run snapshot` after a change to the dofile code, a wheel or the Pyodide version. A Pyodide upgrade also needs
  the loader's patch updated. Only the page writes the start files' Cache, never the worker (`docs/pyodide-snapshot.md`).
- **The files live in dofile's own store** (`src/engine/store.ts`, IndexedDB); the worker's `/work` is an in-memory copy. **The
  journal is the only way a page change reaches `/work`**: never write a file through the worker alone. A run's changes are found by
  modification time **and** size; do not drop either. Contract: SPEC section 7.
- **One browser tab owns the files and the engine** (`src/engine/lock.ts`). A tab without the lock starts no worker and writes nothing.
- **Errors from `client.ts` carry a `kind`** (`ClientError` in `src/engine/types.ts`), and the worker's answers a `name`, a `type` and, for a
  failed run, `saved` (its files). Keep these on a new failure path: the page decides from them, never from the text.
- **The Web Worker is built as one file** (`inlineDynamicImports` in `vite.config.ts`): a chunk that imports the worker's entry made
  iOS Safari run it twice.
- **No pandas in the page**, so `export sasxport` is rc 199 there (ODT-32), and cases 1701 and 1911 are a strict xfail in
  `scripts/check-snapshot.ts`.
- **Two origins, two Workers:** the landing and commands pages at `https://dofile.dev/` (`src/site/`, static HTML that works with
  scripts off), the editor at `https://app.dofile.dev/`. The addresses are one setting, `scripts/urls.ts`; the editor's code uses
  `import.meta.env.BASE_URL` or `LANDING_URL` (`app/env.ts`). SPEC section 8, "URLs".
- **Generated files:** `src/stata/commands.json` (`npm run commands`) and `src/app/controllers/sample-files.ts` (`npm run sample`).

## Python files the page runs (`src/dofile/`, web demo only)

`browser.py` (what `src/engine/worker.ts` calls), `pathshim.py` (maps file names into the working folder; replaces `cd`)
and `linalgshim.py` (makes numpy's `inv`, `solve` and `cholesky` raise `LinAlgError` in Pyodide; the engine relies on
that exception). The rest is in each module's docstring.
