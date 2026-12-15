import assert from "node:assert/strict";
import { test } from "node:test";
import { ComposerVim } from "../packages/protocol/src/composer-vim.mts";

function harness(text, at = 0) {
  const vim = new ComposerVim();
  let p = { text, at };
  return {
    vim,
    keys: (...keys) => {
      for (const key of keys) p = vim.key(key, p) ?? p;
      return p;
    },
    insert: (value) => {
      p = {
        text: p.text.slice(0, p.at) + value + p.text.slice(p.at),
        at: p.at + value.length,
      };
    },
    replace: (value) => {
      p = vim.replaceInput(p, value);
    },
    search: (value) => {
      p = vim.submitSearch(value) ?? p;
      return p;
    },
  };
}

test("counted motions, operator, line register, undo, redo, repeat", () => {
  const a = harness("one two three four");
  assert.equal(a.keys("2", "d", "w").text, "three four");
  assert.equal(a.keys(".").text, "");
  assert.equal(a.keys("u").text, "three four");
  assert.equal(a.keys("Ctrl-r").text, "");
  const b = harness("one\ntwo\nthree");
  assert.equal(b.keys("y", "y", "j", "p").text, "one\ntwo\none\nthree");
  const c = harness("one\ntwo", 4);
  assert.equal(c.keys("d", "d").text, "one");
  assert.equal(c.keys("P").text, "two\none");
});

test("insert and change are undoable as edits, one-letter cw preserves the separator", () => {
  const a = harness("a b");
  assert.equal(a.keys("c", "w").text, " b");
  assert.equal(a.vim.mode, "insert");
  a.insert("cherry");
  assert.equal(a.keys("Escape").text, "cherry b");
  assert.equal(a.keys("u").text, "a b");
  assert.equal(a.keys("Ctrl-r").text, "cherry b");
  assert.equal(a.vim.mode, "normal");
});

test("grapheme-safe delete and replace; multiline motion and find", () => {
  const a = harness("👩🏽‍💻é中文");
  assert.equal(a.keys("2", "x").text, "中文");
  assert.equal(a.keys("r", "界").text, "界文");
  const b = harness("abcd\nx\n12345", 2);
  assert.equal(b.keys("j", "j").at, 9);
  assert.equal(b.keys("f", "5").at, 11);
  assert.equal(b.keys("t", "1").at, 11);
  assert.equal(b.keys("T", "1").at, 8);
});

test("search, text objects, replace, and pending resets preserve drafts", () => {
  const a = harness("x (foo) y foo");
  assert.equal(a.keys("/").at, 0);
  assert.equal(a.search("foo").at, 3);
  assert.equal(a.keys("n").at, 10);
  assert.equal(a.keys("N").at, 3);
  assert.equal(a.keys("d", "i", ")").text, "x () y foo");
  const b = harness("cat dog");
  b.keys("R");
  b.replace("h");
  b.replace("e");
  assert.equal(b.keys("Escape").text, "het dog");
  assert.equal(b.keys("w", ".").text, "het heg");
  b.keys("d");
  b.vim.resetDraft();
  assert.equal(b.keys("w").text, "het heg");
});
