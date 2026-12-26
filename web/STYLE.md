# Code style

How we write TypeScript and UI code. Nothing here is about one project: a project's own names, files, checks and exceptions
belong in its own documents.

## Comments

**No comment by default.** A comment stays only if someone competent, reading the code, its names and its types, would
still be confused or make a wrong change without it. Make the code or the name say it first.

What earns its place, in as few words as it takes:

- **Strange code that must stay strange:** it looks wrong or needless, and tidying it would break something (a browser
  quirk, a race, a workaround). Say what breaks. Strange code with no such reason is a smell: rewrite it.
- **Type-level code:** a type that exists only as a compiler check looks unused, so say what it checks; dense type algebra
  gets a line on what it works out.
- **What the types cannot say:** a unit, what null means, an order that matters.
- **A guide to a core idea,** in the code that carries the architecture (state machines, concurrency, protocols): a short
  comment that teaches a reader the design. Once, where the idea lives.
- **A file header,** 1-3 lines, when the name does not say the file's role.

**In tests,** the reader is someone whose change just broke the test. A comment stays only if it prevents a wrong fix: why a
wait or an odd step must be there, or where a number comes from. The test's name and its assertions say the rest.

What goes: a restatement of the code, a list of what a function does or who calls it, a description of another file, a
fact said elsewhere, history (git has it).

**Tool directives** (a comment that silences a linter or a bundler) are rare. First ask whether the
code is wrong, then whether the rule is wrong for the whole project. What is left is a real exception: it stays on its
line with the reason, where a reader of the code meets it. An exception for one file never goes in the tool's config,
where it would be forgotten.

## Functions

- **A function that returns a promise is `async`,** and says so in its return type. An exception (a cached promise, a
  promise-like object, a deliberate synchronous throw) gives its reason.
- **A promise nothing waits for is marked `void`.** A linter finds only part of the cases, so look for them when reading.
- **In an object literal, a named function is a method** (`async handle(args) { ... }`), not an arrow property, unless it
  needs the enclosing `this`.

## Exports

**A file exports inline, in one block at its end:** imports, then the private types, state and helpers, then what it
exports.

- **The file's logic comes first.** Where that order would break it up:
  - a file meant to be read from top to bottom keeps its order, with each helper beside what it serves, and says so;
  - a file written as a story, with few exports for its length, ends with one `export { ... }` list.
- **A section heading moves with its items:** after a reorder, check that each still heads what it names.

## Shared UI pieces

Shared components and hooks are a small library: a consumer learns one contract.

- **A component that draws its own element owns it.** It takes no element. One that exposes its root takes the standard
  `ref` prop.
- **A hook that acts on an element takes a function that finds it,** never a ref or an element, and calls it when the
  element is used (a layout effect, an event handler), never while rendering.
- **A hook returns the ref to attach.** A consumer makes a ref only for its own use.
- **A function called at event time with the element in hand takes the element.**
- **Options are one object after what is acted on,** never a list of positional flags or a boolean positional parameter.

## Naming

- **A name states nothing false.** Text is not a path, `next` is not the last, `At` is a time or a position, `MB`
  is not MiB.
- **One word per concept, one concept per word.** A project's glossary fixes its domain words.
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

## Imports

- Another folder's code is imported by its root alias, the same folder's by a relative path, always with the extension.
- A type import is its own `import type` line.
- Imports sort general to specific, in groups separated by blank lines: the platform, packages, types, pure helpers,
  state, controllers, shared UI, views, the same folder.
- File names are kebab-case; a component's file is PascalCase.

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
- One declaration per statement, then related declarations grouped by blank lines. A linter can check this.

A formatter keeps a blank line but never adds one, so a reader finds the breaks that have no comment and no block edge.
