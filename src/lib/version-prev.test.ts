// Run: node --experimental-strip-types --test src/lib/version-prev.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { previousVersionId } from "./version-prev.ts";

const v = (id: string, created_at: string, branch_id: string | null = null, parent_id: string | null = null) => ({ id, created_at, branch_id, parent_id });
const list = [
  v("m3", "2026-01-03"), v("b2", "2026-01-02T12", "B"), v("m2", "2026-01-02"), v("b1", "2026-01-01T12", "B"), v("m1", "2026-01-01"),
];

test("uses the recorded parent first", () => {
  assert.equal(previousVersionId(v("x", "2026-01-04", null, "m1"), list), "m1");
});

test("falls back to the next older version on the same line, in any input order", () => {
  assert.equal(previousVersionId(list[0], list), "m2");
  assert.equal(previousVersionId(list[0], [...list].reverse()), "m2");
  assert.equal(previousVersionId(list[1], list), "b1");
});

test("a branch's first version compares with its starting point; the very first version has none", () => {
  assert.equal(previousVersionId(list[3], list, (b) => (b === "B" ? "m1" : null)), "m1");
  assert.equal(previousVersionId(list[3], list), null);
  assert.equal(previousVersionId(list[4], list), null);
});

test("same timestamp is ordered by id and never returns itself", () => {
  const same = [v("a", "t"), v("b", "t")];
  assert.equal(previousVersionId(same[1], same), "a");
  assert.equal(previousVersionId(same[0], same), null);
  assert.equal(previousVersionId(v("s", "t", null, "s"), [v("s", "t", null, "s")]), null);
});
