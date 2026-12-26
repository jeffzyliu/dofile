---
paths:
  - "web/**/*.{ts,tsx}"
---

# Code (web/)

## Functions

- **A function that returns a promise says so in its return type.** The check that it is `async` sees only a written one.
- **A promise nothing waits for is marked `void`.** A linter finds only part of the cases, so look for them when reading.
- **In an object literal, a named function is a method** (`async handle(args) { ... }`), not an arrow property, unless it
  needs the enclosing `this`.

## Exports

A file exports inline, in one block at its end, after the private types, state and helpers. **The file's logic comes first,** so where that
order would break it up:

- a file meant to be read from top to bottom keeps its order, with each helper beside what it serves, and says so;
- a file written as a story, with few exports for its length, ends with one `export { ... }` list.

A section heading moves with its items: after a reorder, check that each still heads what it names.

## Spacing

**A function body over about twelve lines is written in paragraphs: a blank line between steps, and above a comment
that opens one.**

- A blank line above a full-line comment inside a body, unless it is the first line of its block.
- A blank line after the opening run of guard clauses.
- A blank line before and after a multi-line local function, and after a multi-line `if`, `for` or `try` block.
  No blank line before a lone closing `return` or `continue`.
- A trailing comment that pushes its line past about 100 columns moves to its own line above.
- Braces on a conditional that has an `else` or spans more than one line; one-line guards stay.
- In tests, a blank line between set-up, action and assertions.
- Related declarations are grouped by blank lines.

A formatter keeps a blank line but never adds one, so a reader finds the breaks that have no comment and no block edge.
