import { test } from "node:test";
import assert from "node:assert/strict";
import { HTML_LIMIT, putReport, readReport, reportsIn, validateReport } from "./html-report.ts";
import { fromMdBlocks, toMdBlocks } from "./blocks/shared.ts";

const data = { title: "현황", html: "<h1>표</h1><style>h1 { color:blue }</style>" };
test("HTML report survives a Newtion Markdown fence, including Korean text", () => {
  const [block] = putReport([], data, "abc", false);
  const md = toMdBlocks([block]);
  assert.equal(md[0].props.language, "newtion-htmlReport");
  assert.deepEqual(readReport(fromMdBlocks(md)[0].props.data), { ...data, height: 560 });
});

test("validate size in bytes, restrict URLs, reject mixed sources and malformed data", () => {
  assert.throws(() => validateReport({ ...data, html: "한".repeat(Math.ceil(HTML_LIMIT / 3)) }));
  assert.throws(() => validateReport({ ...data, height: 1201 }));
  for (const url of ["http://example.org", "javascript:alert(1)", "https://a:p@example.org", "data:text/html,a", ""]) {
    assert.throws(() => validateReport({ title: "test", url }));
  }
  assert.throws(() => validateReport({ ...data, url: "https://example.org" }));
  assert.equal(validateReport({ title: "link", url: "https://example.org" }).url, "https://example.org/");
  assert.equal(readReport("invalid"), null);
});

test("replace only the targeted report, including nested reports, fail if missing", () => {
  const other = { type: "paragraph", id: "a" };
  const current = [other, { type: "toggleListItem", children: putReport([], data, "abc", false) }];
  const next = putReport(current, { ...data, title: "새 제목" }, "abc", true);
  assert.equal(next[0], other);
  assert.equal(reportsIn(next)[0].id, "abc");
  assert.equal(reportsIn(next)[0].report?.title, "새 제목");
  assert.equal(reportsIn(current)[0].report?.title, "현황");
  assert.throws(() => putReport(current, data, "a", true));
  assert.throws(() => putReport(current, data, "unknown", true));
});
