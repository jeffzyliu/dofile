# Code style (web/)

How the web demo's TypeScript is written; `web/CLAUDE.md` holds the architecture rules and the commands. Read this
before writing or reviewing code in `web/`. A rule that a check enforces names the check.

## Comments

**No comment by default.** A comment stays only if someone competent, reading the code, its names and its types, would
still be confused or make a wrong change without it. Make the code or the name say it first.

What earns its place, in as few words as it takes:

- **Strange code that must stay strange:** it looks wrong or needless, and tidying it would break something (a browser
  quirk, a race, a workaround). Say what breaks. Strange code with no such reason is a smell: rewrite it.
- **What the types cannot say:** a unit, what null means, an order that matters.
- **A guide to a core idea,** in the engine, the state machine and the generator-based turns: a short comment that
  teaches a reader the design (why the page fetches for the worker, what a ticket is for). Once, where the idea lives.
- **A file header,** 1-3 lines, when the name does not say the file's role.

What goes: a restatement of the code, a list of what a function does or who calls it, a description of another file, a
fact said elsewhere, history (git has it), and links into `docs/archive/`.

**Tool directives** (`biome-ignore`, `@vite-ignore`) are near zero: the finding means the code is wrong or the rule is.
Fix that one; a rule that is wrong for a kind of file is changed in `biome.json`. `@ts-expect-error` in a type test is an
assertion, not a directive.

## Functions

- **A function with an explicit `Promise<...>` return type is `async`** (Grit rule in `biome/architecture.grit`;
  syntactic, so it does not see an inferred type). An exception (a cached promise, a promise-like object, a deliberate
  synchronous throw) takes `// biome-ignore lint/plugin: <reason>`.
- **A promise nothing waits for is marked `void`.** Biome's `noFloatingPromises` is an error but finds only part of the
  cases (a bare `navigator.storage.persist()` passes), so look for them when reading too.
- **In an object literal, a named function is a method** (`async handle(args) { ... }`), not an arrow property
  (`handle: async (args) => ...`), unless it needs the enclosing `this`. No rule checks it; convert an older file's
  arrow properties when you change the file.

## Exports

**A file in `src/` exports inline, in one block at its end** (Biome `useExportsLast`): imports, then the private types,
state and helpers, then what it exports. `grep -n '^export' <file>` lists what a module offers
(in a file that ends with a list, read the list).

- **The file's logic comes first.** Where that order would break it up, one of two exceptions:
  - A pure file whose order follows a spec, with its private helpers beside the exports they serve, starts with
    `// biome-ignore-all lint/style/useExportsLast: <reason>` (`engine/machine.ts`).
  - A file written as a story, with few exports for its length, keeps its order and ends with one `export { ... }` list
    (`controllers/engine.ts`). So does a file whose own statements must follow the exported value (`controllers/store.ts`).
- **A `// ---- section ----` header moves with its items:** after a reorder, check that each still heads what it names.

## UI helpers (`app/ui/`)

The shared pieces (components, hooks) are a small library: a consumer learns one contract.

- **A component that draws its own element owns it.** It takes no ref and no element (`Dialog`, `Tablist`,
  `DismissibleBanner`). One that exposes its root takes the standard `ref` prop (`MenuButton`, `Banner`).
- **A hook that acts on an element takes it as `get`**, an optional field of its options object:
  `(own) => HTMLElement | null` (`Get<T>`, `ui/dom/element.ts`), where `own` is the hook's own element, null before mount. It is
  read where the element is used (a layout effect, an event handler), never while rendering. Without `get` the hook acts
  on its own element. A hook never takes a ref or an element.
- **A hook returns the ref to attach.** The consumer writes `const ref = useX<HTMLButtonElement>()` and `ref={ref}`, and
  imports `useRef` only for a ref it uses itself. When a second helper needs the same element it gets
  `get: () => ref.current`. Attach the returned ref whenever `get` reads `own` (it is the hook's own element); ignore it only when `get` ignores `own`.
- **A function called at event time with the element in hand takes the element** (`openMenu({ anchor })`): `get` is for
  what must be found later.
- **Options are one object after what is acted on** (`useFocusTarget(name, { get, key, focus })`, `register(name, { get,
  key, focus })`, `closeMenu({ restoreFocus })`), never a list of positional flags or a boolean positional parameter.
- **Imports:** a consumer reaches the focus hooks through `ui/focus/hooks.ts` and the plain focus functions
  (`focusStable`, `ask`, `focusNow`) through `state/focus-targets.ts`. `ui/` imports nothing from `views/`, and of `controllers/` only `clip.ts` and `start.ts`
  (`test/imports.test.ts`). A file that a Node test imports (`focus-targets.ts`) holds no hook.
- Focus rules: `docs/web-page-flows.md`, section 1, and `docs/design/focus-targets.md`.

## Naming

- **A name states nothing false.** Text is not a path, `next` is not the last, `At` is a time or a position, `MB`
  is not MiB.
- **One word per concept, one concept per word, per module.** The glossary below fixes the domain words.
- **Length follows lifetime.** A `const` in a callback or a function under about ten lines may be short. A `let`,
  module state, or anything live across a loop or an `await` says what it holds.
- **The kind is in the name:** `...Count`, plurals, `...Paths`, `xByKey`, and the unit (`Ms`, `S`, `Px`,
  `Bytes`, `Mib`). A 1-based position is a `number`, not an `index`.
- **Booleans:** a bare adjective is fine when the owner supplies the subject or it mirrors a DOM attribute
  (`disabled`, `open`). Otherwise `is`, `has`, `can`, `will` or a participle with its context. Never
  negated, never a bare noun or verb.
- **Functions:** an action is a verb; a pure derivation may be a noun; a notification is past tense (`ended`); a
  predicate is `is`, `has` or `can`. A participle never names something that returns a non-boolean or has effects.
- **A promise executor's callbacks** are `resolve` and `reject` (`_` for an unused first one).
- **Two index spaces get two names.** `at` is only ever an index.
- **A field and the local that feeds it share a name.** A wire name from Python stays and is translated once.
- **Short names are a closed list:** `e`, `el`, `io`, `rc`, `py`, `st`, `m`, `vv`, and the tags `s`,
  `d`, `b`, `t`, `do`. `t0` only where the module has one clock.
- **No type name shadows a DOM global** (`Event`, `Request`, `Storage`).
- **A name that needs five words** is a sign to extract.

Leave alone: booleans that mirror the DOM or have an owner (`disabled`, `open`, `tab.dirty`, `isPhone`); the
discriminant tags `s`, `d`, `b`, `t`, `do` (SPEC, tests, the e2e hook); wire names from Python
(`fresh_locals`, `e_changed`); geometry and math locals; noun-named pure functions (`parentOf`, `baseName`).

Before a rename, grep `biome/architecture.grit` and `test/imports.test.ts`: they match identifiers by name.
Renames happen inside the restructure that owns the file, and never in the same commit as a spacing change.

Imports: code in another folder is imported by its root (`#app/`, `#engine/`, `#stata/`, `#site/`: `package.json`, `imports`), code in the same folder as `./x.ts`, always with the extension (`.tsx` too), but for a view folder, which is `#views/<folder>`; file names are kebab-case, `.tsx` PascalCase but `index.tsx` and `main.tsx` (Biome `useFilenamingConvention`); a stylesheet's path is relative. A type import is its own `import type` line, apart from the value import of the same module (Biome `useImportType`, `separatedType`). Imports sort general to specific in blank-line groups (`biome.json`, `assist`): `node:`/`bun:`, packages, then the app's own: types, pure helpers (`lib/`, `stata/`, `machine`), `state/`, `engine/` and `controllers/`, `ui/`, `#views/`, the rest of `#app/`, the same folder's; a bare `import "x.css"` stays where it is.

### Glossary

One word per concept. Wire names (the worker protocol, `start-files.json`, the test hook, state tags, SPEC) keep their
spelling; code translates them once. `URL` is spelt in capitals inside a name (`indexURL`, `heapURL`, `snapshotURL`).

- **A request number from the machine:** `ticket` (type `Ticket`), on states, events, effects and client calls. Not
  `id`, `download`, `worker`, `take`, `n`.
- **Decompression:** `unpack` for the verb; `decoder` for which one. Not `inflate`, `decompress`, `decode` (that is
  text), `how`.
- **The build:** `built` (the build number) and `buildId` (its string) together; `Build` is the part of the start files
  that `mount` needs. Not `version`.
- **The Python module:** `browser` (`dofile.browser`), type `Browser`; the web browser is never a variable. Not
  `engine`.
- **The start files:** `StartFiles`, `startFiles`, `start-files.json`; "list" only as a local alias. The state tags
  (`starting-list`, `list-*`) are tags, not names. Not `List`.
- **An open file in the editor:** `EditorTab` (the type); `tab`, `tabs`, `activeTab` only in editor and files code and
  the test hook; `editorTab` anywhere else. Not `OpenTab`, bare `tab` outside those.
- **A tab of the Output pane:** `outputTab`.
- **The phone's bottom bar:** `phoneView` (SPEC's "Views tablist"). Not `phoneTab`.
- **A browser tab:** `browserTab`; `otherTab` and `other-tab-*` mean another browser tab (wire names,
  kept). The words the visitor reads stay "another tab", "this tab". Not `page`, bare `tab`.
- **The Web Lock `dofile-engine`:** `engineLock` (`engine/lock.ts`). Not `tabLock`, `engine/tab.ts`.
- **A run:** `run` is the record (type `RunHead`); `runId` its number; `runHandlers` the controller's handlers; a count
  says what it counts (`engineRuns`, `runsInFlight`). "Run" the verb is the wire's op and the visitor's word. Not `runs`
  for a count or the handlers.
- **The snapshot:** `snapshot` alone only as the wire or data key; `snapshotStart` (a snapshot start, boolean),
  `snapshotURL` (its folder), `heap` (the heap file or its bytes), `snapshotFiles` (the group). Not `snapshot` for any
  of these, `snapshotBase`, `fromSnapshot`.

The DOM's own words stay: `role="tab"`, `.tabbar`.

## Spacing

**A function body over about twelve lines is written in paragraphs: a blank line between steps, and above a comment
that opens one.** The line width stays 120.

- A blank line above a full-line comment inside a body, unless it is the first line of its block.
- A blank line after the opening run of guard clauses.
- A blank line before and after a multi-line local function, and after a multi-line `if`, `for` or `try` block.
  No blank line before a lone closing `return` or `continue`.
- A trailing comment that pushes its line past about 100 columns moves to its own line above.
- Braces on a conditional that has an `else` or spans more than one line; one-line guards stay.
- In tests, a blank line between set-up, action and assertions.
- One declaration per statement, then related declarations grouped by blank lines. Biome's `useSingleVarDeclarator`
  checks this.

No other rule checks spacing, and the formatter keeps a blank line but never adds one: a reader finds the breaks that
have no comment and no block edge.
