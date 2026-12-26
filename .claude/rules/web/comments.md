---
paths:
  - "web/**/*.{ts,tsx,css,grit}"
---

# Comments (web/)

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
