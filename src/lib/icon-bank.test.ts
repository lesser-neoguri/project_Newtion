// Run: node --experimental-strip-types --test src/lib/icon-bank.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { asCustomIcon, ICON_BANK, searchIcons } from "./icon-bank.ts";

test("icon search: Korean and English keywords", () => {
  assert.ok(searchIcons("일정").includes("🗓️"));
  assert.ok(searchIcons("budget").includes("💰"));
  assert.ok(searchIcons("BUG").length > 0, "case-insensitive");
  assert.deepEqual(searchIcons("zzzz-없음"), []);
});

test("icon bank is large, in several categories, with no duplicate emoji", () => {
  const all = ICON_BANK.flatMap((c) => c.items.map(([e]) => e));
  assert.ok(all.length >= 200, `only ${all.length} icons`);
  assert.ok(ICON_BANK.length >= 6, `only ${ICON_BANK.length} categories`);
  assert.equal(new Set(all).size, all.length);
});

test("asCustomIcon accepts one pasted emoji, rejects text", () => {
  assert.equal(asCustomIcon("🦄"), "🦄");
  assert.equal(asCustomIcon(" 👩‍💻 "), "👩‍💻");
  assert.equal(asCustomIcon("abc"), null);
  assert.equal(asCustomIcon("🦄🦄"), null);
});
