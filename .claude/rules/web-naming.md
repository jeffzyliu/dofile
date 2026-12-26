---
paths:
  - "web/**/*.{ts,tsx}"
---

# Names (web/)

## Naming

- **A name states nothing false.** Text is not a path, `next` is not the last, `At` is a time or a position, `MB`
  is not MiB.
- **One word per concept, one concept per word.** The glossary below fixes the domain words.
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
- **Two index spaces get two names.**
- **A field and the local that feeds it share a name.** A name from another system (a wire format) stays as it is and is
  translated once.
- **Short names are a closed list,** kept by the project.
- **No type name shadows a DOM global** (`Event`, `Request`, `Storage`).
- **A name that needs five words** is a sign to extract.
- **A rename has its own commit,** never shared with a spacing change.

## Glossary

One word per concept. Names that cross a boundary (the worker protocol, `start-files.json`, state tags, SPEC, the DOM)
keep their spelling. Biome bans the old names that are never right; these need judgment:

- **`ticket`:** the number of a request the machine issued.
- **`unpack`, `decoder`:** decompression, and which one does it. `decode` is for text.
- **`built`, `buildId`:** a build's number and its string. **`Build`:** what `mount` needs of the start files.
- **`browser`:** the Python module `dofile.browser`, never the web browser.
- **`EditorTab`:** a file open in the editor; `tab` alone only in editor and files code, `editorTab` elsewhere.
  **`outputTab`:** a tab of the Output pane. **`phoneView`:** what the phone's bottom bar picks. **`browserTab`,
  `otherTab`:** tabs of the web browser.
- **`engineLock`:** the Web Lock that lets one browser tab own the engine.
- **`run`:** a run's record; a count says what it counts (`engineRuns`, `runsInFlight`).
- **`snapshotStart`, `snapshotURL`, `snapshotFiles`, `heap`:** whether a start uses the snapshot, its folder, its files,
  and the memory image in it.
