---
paths:
  - "web/**/*.{ts,tsx}"
---

# Code (web/)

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
