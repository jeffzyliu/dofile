# Conventions (web/)

What `STYLE.md` leaves to the project: dofile's own names, files, checks and exceptions.

## What a check enforces

- **Promises:** a Grit rule in `biome/architecture.grit` wants `async` on a function with an explicit `Promise<...>` return
  type (syntactic: it does not see an inferred type; an exception takes `// biome-ignore lint/plugin: <reason>`). Biome's
  `noFloatingPromises` misses some cases (a bare `navigator.storage.persist()` passes).
- **Exports:** Biome `useExportsLast`, in `src/`. `engine/machine.ts` is the file read from top to bottom, and says so on its
  first lines. `controllers/engine.ts` is a story that ends with one export list; so does `controllers/store.ts`, whose own
  statements must follow the exported value. `grep -n '^export' <file>` lists what a module offers (or read the list).
- **One declaration per statement:** Biome `useSingleVarDeclarator`. Nothing checks the rest of the spacing rules, nor
  methods in object literals.

## Imports

Code in another folder is imported by its root (`#app/`, `#engine/`, `#stata/`, `#site/`: `package.json`, `imports`), code in the same folder as `./x.ts`, always with the extension (`.tsx` too), but for a view folder, which is `#views/<folder>`; file names are kebab-case, `.tsx` PascalCase but `index.tsx` and `main.tsx` (Biome `useFilenamingConvention`); a stylesheet's path is relative. A type import is its own `import type` line, apart from the value import of the same module (Biome `useImportType`, `separatedType`). Imports sort general to specific in blank-line groups (`biome.json`, `assist`): `node:`/`bun:`, packages, then the app's own: types, pure helpers (`lib/`, `stata/`, `machine`), `state/`, `engine/` and `controllers/`, `ui/`, `#views/`, the rest of `#app/`, the same folder's; a bare `import "x.css"` stays where it is.

## UI helpers (`app/ui/`)

`STYLE.md` ("Shared UI pieces") has the contract. Here:

- **Components:** `Dialog`, `Tablist` and `DismissibleBanner` own their element; `MenuButton` and `Banner` take `ref`.
- **A hook's element getter is `get`,** an optional field of its options: `(own) => HTMLElement | null` (`Get<T>`,
  `ui/dom/element.ts`), where `own` is the hook's own element, null before mount. Without `get` the hook acts on its own
  element.
- **The returned ref:** `const ref = useX<HTMLButtonElement>()`, then `ref={ref}`; a second helper on the same element gets
  `get: () => ref.current`. Attach the ref whenever `get` reads `own`; ignore it only when `get` ignores `own`.
- **Imports:** a consumer reaches the focus hooks through `ui/focus/hooks.ts` and the plain focus functions
  (`focusStable`, `ask`, `focusNow`) through `state/focus-targets.ts`. `ui/` imports nothing from `views/`, and of
  `controllers/` only `clip.ts` and `start.ts` (`test/imports.test.ts`). A file that a Node test imports
  (`focus-targets.ts`) holds no hook.
- Focus rules: `docs/web-page-flows.md`, section 1, and `docs/design/focus-targets.md`.

## Names

- **Short names:** `e`, `el`, `io`, `rc`, `py`, `st`, `m`, `vv`, and the tags `s`,
  `d`, `b`, `t`, `do`. `t0` only where the module has one clock.
- `at` is only ever an index.
- **Leave alone:** booleans that mirror the DOM or have an owner (`disabled`, `open`, `tab.dirty`, `isPhone`); the
  discriminant tags `s`, `d`, `b`, `t`, `do` (SPEC, tests, the e2e hook); wire names from Python
  (`fresh_locals`, `e_changed`); geometry and math locals; noun-named pure functions (`parentOf`, `baseName`).
- Before a rename, grep `biome/architecture.grit` and `test/imports.test.ts`: they match identifiers by name.

## Glossary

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
