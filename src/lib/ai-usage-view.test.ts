import { test } from "node:test";
import assert from "node:assert/strict";
import { byFeature, tokens, totals, usd, type UsageRow } from "./ai-usage-view.ts";

const rows: UsageRow[] = [
  { day: "2026-12-09", feature: "chat", model: "claude-opus-5-5", calls: 2, input_tokens: 1000, output_tokens: 500, cache_read_tokens: 9000, cost_usd: "0.0158", estimated: true, unpriced: 0 },
  { day: "2026-12-08", feature: "tidy", model: "claude-opus-5-5", calls: 1, input_tokens: 4000, output_tokens: 2000, cost_usd: 0.056, estimated: false, unpriced: 0 },
  { day: "2026-12-08", feature: "tidy", model: "future", calls: 1, input_tokens: 10, output_tokens: 10, cost_usd: null, estimated: false, unpriced: 1 },
];

test("totals add calls, tokens (incl. cache) and cost; estimated and unpriced are carried", () => {
  const t = totals(rows);
  assert.equal(t.calls, 4);
  assert.equal(t.input, 1000 + 9000 + 4000 + 10);
  assert.equal(t.output, 2510);
  assert.equal(Math.round(t.cost * 10000) / 10000, 0.0718);
  assert.equal(t.estimated, true);
  assert.equal(t.unpriced, 1);
});

test("per feature, most expensive first, with Korean labels", () => {
  const f = byFeature(rows);
  assert.deepEqual(f.map((x) => x.label), ["문서 정리", "AI 질문"]);
  assert.equal(f[0].t.calls, 2);
});

test("formatting", () => {
  assert.equal(usd(0.014), "$0.0140");
  assert.equal(usd(12.345), "$12.35");
  assert.equal(tokens(950), "950");
  assert.equal(tokens(12_345), "12K");
  assert.equal(tokens(1_250_000), "1.3M");
});
