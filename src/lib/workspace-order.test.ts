// Run: node --experimental-strip-types --test src/lib/workspace-order.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { moveId, sortByOrder } from "./workspace-order.ts";

test("moveId swaps neighbours and ignores out-of-range moves", () => {
  assert.deepEqual(moveId(["a", "b", "c"], "a", 1), ["b", "a", "c"]);
  assert.deepEqual(moveId(["a", "b", "c"], "c", -1), ["a", "c", "b"]);
  const ids = ["a", "b"];
  assert.equal(moveId(ids, "a", -1), ids);
  assert.equal(moveId(ids, "b", 1), ids);
  assert.equal(moveId(ids, "zz", 1), ids);
});

test("sortByOrder keeps saved order and puts new workspaces last in original order", () => {
  const list = [{ id: "n1" }, { id: "a" }, { id: "n2" }, { id: "b" }];
  assert.deepEqual(sortByOrder(list, ["b", "a", "gone"]).map((x) => x.id), ["b", "a", "n1", "n2"]);
  assert.deepEqual(sortByOrder(list, []).map((x) => x.id), ["n1", "a", "n2", "b"]);
});
