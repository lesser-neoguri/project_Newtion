import { test } from "node:test";
import assert from "node:assert/strict";
import { makeSnippet, pageIdFromPath } from "./search.ts";

test("snippet around the first match, case-insensitive, with ellipses", () => {
  const s = makeSnippet("aaaaaaaaaa Hello World bbbbbbbbbb", "hello", 5);
  assert.deepEqual(s, { before: "…aaaa ", hit: "Hello", after: " Worl…" });
});

test("snippet without ellipses when the text is short", () => {
  assert.deepEqual(makeSnippet("회의록에 사과 이야기", "사과"), { before: "회의록에 ", hit: "사과", after: " 이야기" });
});

test("no snippet when nothing matches or the term is blank", () => {
  assert.equal(makeSnippet("abc", "x"), null);
  assert.equal(makeSnippet("abc", "  "), null);
  assert.equal(makeSnippet("", "a"), null);
});

test("page id from the current path", () => {
  const id = "0f8b1a8e-1c1d-4f7e-9a59-1f6f0d9a2b3c";
  assert.equal(pageIdFromPath(`/w/abc/p/${id}`), id);
  assert.equal(pageIdFromPath(`/w/abc/p/${id}?v=1`), id);
  assert.equal(pageIdFromPath("/w/abc"), null);
  assert.equal(pageIdFromPath("/w/abc/settings"), null);
  assert.equal(pageIdFromPath(null), null);
});
