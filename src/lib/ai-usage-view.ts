/** Pure helpers for the AI usage screen. */

export type UsageRow = {
  day: string; feature: string; model: string; calls: number;
  input_tokens: number; output_tokens: number; cache_read_tokens?: number; cache_write_tokens?: number;
  cost_usd: number | string | null; estimated: boolean; unpriced: number;
};

export const FEATURE_LABEL: Record<string, string> = {
  tidy: "문서 정리", chat: "AI 질문", "icon-suggest": "아이콘 추천",
  "search-ai": "AI 검색", "page-ask": "페이지 질문", "schedule-ai": "AI 일정",
};

export type UsageTotals = { calls: number; input: number; output: number; cost: number; estimated: boolean; unpriced: number };

export function totals(rows: UsageRow[]): UsageTotals {
  const t: UsageTotals = { calls: 0, input: 0, output: 0, cost: 0, estimated: false, unpriced: 0 };
  for (const r of rows) {
    t.calls += Number(r.calls) || 0;
    t.input += (Number(r.input_tokens) || 0) + (Number(r.cache_read_tokens) || 0) + (Number(r.cache_write_tokens) || 0);
    t.output += Number(r.output_tokens) || 0;
    if (r.cost_usd != null) t.cost += Number(r.cost_usd) || 0;
    t.estimated ||= !!r.estimated;
    t.unpriced += Number(r.unpriced) || 0;
  }
  return t;
}

export function byFeature(rows: UsageRow[]): { feature: string; label: string; t: UsageTotals }[] {
  const groups = new Map<string, UsageRow[]>();
  for (const r of rows) groups.set(r.feature, [...(groups.get(r.feature) ?? []), r]);
  return [...groups.entries()]
    .map(([feature, rs]) => ({ feature, label: FEATURE_LABEL[feature] ?? feature, t: totals(rs) }))
    .sort((a, b) => b.t.cost - a.t.cost || b.t.calls - a.t.calls);
}

/** "$0.0140" for small amounts, "$12.35" otherwise; "추정" marker is added by the caller. */
export function usd(n: number): string {
  if (!Number.isFinite(n)) return "-";
  return n < 1 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

export function tokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}K`;
  return String(n);
}
