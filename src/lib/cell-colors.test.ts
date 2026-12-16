import { test } from "node:test";
import assert from "node:assert/strict";
import { paintSheetCell, sheetColors, type CellColors } from "./cell-colors.ts";
import { fromMdBlocks, toMdBlocks } from "./blocks/shared.ts";

const sheet: { cols: number; rows: number; cells: Record<string, string>; colors?: CellColors } = {
  cols: 4, rows: 3, cells: { A1: "일정", D3: "=SUM(D1:D2)" },
};

test("sheet colors are optional, isolated from values, and removable even on empty cells", () => {
  const painted = paintSheetCell(paintSheetCell(sheet, "D3", "blue"), "B1", "green");
  assert.equal(sheet.colors, undefined);
  const saved = JSON.parse(JSON.stringify(painted));
  assert.deepEqual(saved.colors, { D3: "blue", B1: "green" });
  assert.equal(saved.cells.D3, "=SUM(D1:D2)");
  const cleared = paintSheetCell(painted, "D3", null);
  assert.deepEqual(cleared.colors, { B1: "green" });
  assert.deepEqual(paintSheetCell(cleared, "B1", null), sheet);
  const block = { type: "sheet", props: { data: JSON.stringify(painted) } };
  assert.deepEqual(JSON.parse(fromMdBlocks(toMdBlocks([block]))[0].props.data), painted);
});

test("shrinking a sheet prunes removed fills and ignores invalid addresses and color values", () => {
  assert.equal(sheetColors(undefined, 4, 4), undefined);
  assert.deepEqual(sheetColors({
    A1: "blue", B3: "red", C1: "green", A0: "yellow", A01: "purple", A2: "constructor", B2: "url(bad)",
  }, 2, 2), { A1: "blue" });
  assert.equal(sheetColors({ Z500: "pink" }, 26, 500)?.Z500, "pink");
});

test("legacy tables stay Markdown and colored tables preserve links, headers and manual widths", () => {
  const old = { type: "table", content: { type: "tableContent", rows: [{ cells: ["시간", "장소"] }] } };
  assert.equal(toMdBlocks([old])[0], old);
  const linked = { type: "tableCell", props: { backgroundColor: "blue" },
    content: [{ type: "link", href: "https://example.org", content: [{ type: "text", text: "호텔", styles: {} }] }] };
  const table = { type: "table", props: {}, children: [], content: {
    type: "tableContent", columnWidths: [170, undefined], headerRows: 1, rows: [{ cells: ["도착", linked] }],
  } };
  const parent = { type: "paragraph", children: [table] };
  const serialized = toMdBlocks([parent]);
  assert.equal(serialized[0].children[0].props.language, "newtion-table");
  assert.deepEqual(fromMdBlocks(serialized), [parent]);
  const invalid = { type: "codeBlock", props: { language: "newtion-table" },
    content: [{ type: "text", text: '{"content":{"type":"tableContent","rows":[null]}}' }] };
  assert.equal(fromMdBlocks([invalid])[0], invalid);
});
