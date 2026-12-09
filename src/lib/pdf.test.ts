import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPdf, clampPage, formatBytes, pdfPath } from "./pdf.ts";

test("only PDFs up to 50MB", () => {
  assert.equal(checkPdf({ name: "a.pdf", type: "application/pdf", size: 10 }), null);
  assert.equal(checkPdf({ name: "A.PDF", type: "", size: 10 }), null);
  assert.match(checkPdf({ name: "a.png", type: "image/png", size: 10 })!, /PDF/);
  assert.match(checkPdf({ name: "a.pdf", type: "application/pdf", size: 51 * 1024 * 1024 })!, /50MB/);
});
test("path and formatting", () => {
  assert.equal(pdfPath("w", "x"), "w/x.pdf");
  assert.equal(formatBytes(2 * 1024 * 1024), "2.0MB");
  assert.equal(clampPage(9, 3), 3);
  assert.equal(clampPage(0, 3), 1);
  assert.equal(clampPage(NaN, 3, 2), 2);
});
