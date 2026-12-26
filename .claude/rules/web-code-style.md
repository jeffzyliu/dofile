---
paths:
  - "web/**/*.{ts,tsx,css,grit}"
---

# Code style (web/)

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
