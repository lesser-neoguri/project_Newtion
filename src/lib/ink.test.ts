import { test } from "node:test";
import assert from "node:assert/strict";
import { addStroke, clampH, decodePoints, encodePoints, INK_DEFAULT, INK_MAX_BYTES, normalizeInk, pathD, pointerDraws, pushPoint, removeStrokes, strokesAt, usedHeight } from "./ink.ts";

const s = (id: string, p: string, w = 2) => ({ id, c: "#1f2328", w, p });

test("points round-trip as integers; odd counts trimmed", () => {
  assert.equal(encodePoints([1.4, 2.6, 10, 20]), "1 3 10 20");
  assert.deepEqual(decodePoints("1 3 10 20"), [1, 3, 10, 20]);
  assert.deepEqual(decodePoints("1 3 10"), [1, 3]);
  assert.deepEqual(decodePoints(""), []);
});
test("pushPoint clamps to the canvas and skips jitter", () => {
  const p: number[] = [];
  assert.ok(pushPoint(p, -5, 10, 500));
  assert.ok(!pushPoint(p, 0.5, 10.5, 500));
  assert.ok(pushPoint(p, 2000, 900, 500));
  assert.deepEqual(p, [0, 10, 1000, 500]);
});
test("path: dot, line, curve", () => {
  assert.equal(pathD([5, 5]), "M5 5l0.01 0");
  assert.equal(pathD([0, 0, 10, 10]), "M0 0L10 10");
  assert.match(pathD([0, 0, 10, 10, 20, 0, 30, 10]), /^M0 0Q10 10 15 5Q20 0 25 5L30 10$/);
});
test("same stroke id is never saved twice", () => {
  let d = INK_DEFAULT;
  const a = addStroke(d, s("a", "0 0 10 10"));
  assert.ok(a.added); d = a.data;
  const again = addStroke(d, s("a", "0 0 10 10"));
  assert.ok(!again.added);
  assert.equal(again.data.strokes.length, 1);
  assert.ok(!addStroke(d, s("b", "")).added, "empty strokes are dropped");
});
test("size limit refuses instead of saving a broken block", () => {
  const big = Array.from({ length: 4000 }, (_, i) => i % 1000).join(" ");
  let d = INK_DEFAULT, err = "";
  for (let i = 0; i < 200 && !err; i++) { const r = addStroke(d, s(`s${i}`, big)); d = r.data; err = r.error ?? ""; }
  assert.match(err, /새 필기 블록/);
  assert.ok(JSON.stringify(d).length <= INK_MAX_BYTES);
});
test("normalize drops junk and duplicate ids, clamps height", () => {
  const d = normalizeInk({ h: 99999, strokes: [s("a", "1 1"), s("a", "2 2"), { id: "", c: "x", w: 1, p: "1 1" }, { id: "c", c: "red", w: 999, p: "1 1" }] as never });
  assert.equal(d.h, 4000);
  assert.deepEqual(d.strokes.map((x) => x.id), ["a", "c"]);
  assert.equal(d.strokes[1].c, "#1f2328");
  assert.equal(d.strokes[1].w, 40);
  assert.equal(clampH(10), 300);
  assert.equal(normalizeInk(null).h, 500);
});
test("eraser hit test and removal", () => {
  const d = { h: 500, strokes: [s("h", "0 100 200 100"), s("v", "500 0 500 400")] };
  assert.deepEqual(strokesAt(d, 100, 105), ["h"]);
  assert.deepEqual(strokesAt(d, 503, 200), ["v"]);
  assert.deepEqual(strokesAt(d, 800, 450), []);
  assert.deepEqual(removeStrokes(d, ["h"]).strokes.map((x) => x.id), ["v"]);
  assert.equal(removeStrokes(d, []), d);
  assert.equal(usedHeight(d), 402);
});
test("who draws: pen and mouse yes, finger only when enabled, palm ignored while pen is down, viewers never", () => {
  assert.ok(pointerDraws({ editable: true, pointerType: "pen", finger: false, penDown: false }));
  assert.ok(pointerDraws({ editable: true, pointerType: "mouse", finger: false, penDown: false }));
  assert.ok(!pointerDraws({ editable: true, pointerType: "touch", finger: false, penDown: false }));
  assert.ok(pointerDraws({ editable: true, pointerType: "touch", finger: true, penDown: false }));
  assert.ok(!pointerDraws({ editable: true, pointerType: "touch", finger: true, penDown: true }));
  assert.ok(!pointerDraws({ editable: false, pointerType: "pen", finger: true, penDown: false }));
});
