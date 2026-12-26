import assert from "node:assert/strict";
import { test } from "node:test";

import { isTypedInput, straighten, straightenInserted } from "#stata/straighten.ts";

test("straighten: curly quotes and the em dash go back to what was typed; the en dash and plain text stay", () => {
  assert.equal(straighten("‘’"), "''");
  assert.equal(straighten("“hello”"), '"hello"');
  assert.equal(straighten("a—b"), "a--b");
  assert.equal(straighten("display “`x’”"), 'display "`x\'"');
  assert.equal(straighten("1–2"), "1–2");
  assert.equal(straighten('display 1 // it\'s "ok"'), 'display 1 // it\'s "ok"');
  assert.equal(straighten(""), "");
});

test("isTypedInput: typing and replacement text; not a paste, a drop, a composition, a deletion or an undo", () => {
  for (const t of ["insertText", "insertReplacementText"]) assert.equal(isTypedInput(t), true, t);
  for (const t of [
    "insertFromPaste",
    "insertFromDrop",
    "insertFromYank",
    "insertCompositionText",
    "insertLineBreak",
    "deleteContentBackward",
    "historyUndo",
    "",
  ])
    assert.equal(isTypedInput(t), false, t);
});

test("straightenInserted: only the text just inserted changes, and the caret stays after it", () => {
  assert.deepEqual(straightenInserted("display “", 9, "“"), { value: 'display "', caret: 9 });

  assert.deepEqual(straightenInserted("ab’cd", 3, "’"), { value: "ab'cd", caret: 3 });

  // an em dash becomes two characters, so the caret moves one further
  assert.deepEqual(straightenInserted("a—b", 2, "—"), { value: "a--b", caret: 3 });

  assert.deepEqual(straightenInserted("“old” x’", 8, "’"), {
    value: "“old” x'",
    caret: 8,
  });

  assert.equal(straightenInserted("abc", 3, "c"), null);
  assert.equal(straightenInserted("abc’", 2, "’"), null);
  assert.equal(straightenInserted("", 0, "’"), null);

  assert.deepEqual(straightenInserted("it’s", 4, "it’s"), { value: "it's", caret: 4 });
});
