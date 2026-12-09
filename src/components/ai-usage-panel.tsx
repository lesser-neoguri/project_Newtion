"use client";

import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { byFeature, tokens, totals, usd, type UsageRow } from "@/lib/ai-usage-view";

type AdminRow = { day: string; user_id: string; display_name: string | null; calls: number; input_tokens: number; output_tokens: number; cost_usd: number | string | null; estimated: boolean; unpriced: number };

/** My AI usage (last 30 days) and, for app admins only, per-user/day totals. */
export function AiUsagePanel({ sb }: { sb: SupabaseClient }) {
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [admin, setAdmin] = useState(false);
  const [adminRows, setAdminRows] = useState<AdminRow[] | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const [{ data, error: e }, { data: isAdmin }] = await Promise.all([
        sb.rpc("my_ai_usage", { p_days: 30 }),
        sb.rpc("is_app_admin"),
      ]);
      if (!live) return;
      if (e) setError("사용량을 불러오지 못했어요.");
      setRows((data ?? []) as UsageRow[]);
      setAdmin(isAdmin === true);
    })();
    return () => { live = false; };
  }, [sb]);

  const t = useMemo(() => totals(rows ?? []), [rows]);
  const features = useMemo(() => byFeature(rows ?? []), [rows]);
  const est = (on: boolean) => (on ? <span className="ml-1 rounded bg-yellow-500/15 px-1 text-[10px] text-yellow-700 dark:text-yellow-300">추정</span> : null);

  return (
    <div data-ai-usage>
      <p className="mb-3 text-xs text-muted">최근 30일 동안 내가 쓴 AI 기능의 호출 수·토큰과 추정 비용이에요 (내 기록만, 관리자여도 여기엔 내 것만 보여요). 질문·답변·문서 내용은 저장하지 않고 개수만 남겨요. 다른 사람은 볼 수 없어요.</p>
      {error && <div className="mb-2 text-sm text-red-500">{error}</div>}
      {rows == null ? (
        <div className="text-sm text-muted">불러오는 중…</div>
      ) : rows.length === 0 ? (
        <div className="text-sm text-muted" data-ai-usage-empty>아직 AI 사용 기록이 없어요.</div>
      ) : (
        <>
          <div className="mb-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-md border border-line p-2"><div className="text-lg font-semibold" data-ai-calls>{t.calls}</div><div className="text-[11px] text-muted">호출</div></div>
            <div className="rounded-md border border-line p-2"><div className="text-lg font-semibold">{tokens(t.input + t.output)}</div><div className="text-[11px] text-muted">토큰 (입력 {tokens(t.input)} · 출력 {tokens(t.output)})</div></div>
            <div className="rounded-md border border-line p-2"><div className="text-lg font-semibold" data-ai-cost>{usd(t.cost)}{est(t.estimated)}</div><div className="text-[11px] text-muted">추정 비용 (USD)</div></div>
          </div>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="py-1 font-normal">기능</th><th className="font-normal">호출</th><th className="font-normal">토큰</th><th className="text-right font-normal">추정 비용</th></tr></thead>
            <tbody>
              {features.map((f) => (
                <tr key={f.feature} className="border-t border-line" data-ai-feature={f.feature}>
                  <td className="py-1">{f.label}</td><td>{f.t.calls}</td><td>{tokens(f.t.input + f.t.output)}</td>
                  <td className="text-right">{usd(f.t.cost)}{est(f.t.estimated)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {t.unpriced > 0 && <p className="mt-2 text-xs text-muted">요율이 등록되지 않은 모델 호출 {t.unpriced}건은 비용에서 빠졌어요.</p>}
          <p className="mt-1 text-xs text-muted" data-ai-estimate-note>비용은 모두 등록된 요율(공개 정가)로 계산한 추정치예요. 실제 청구액이 아니며 다를 수 있어요.</p>
          <p className="mt-1 text-xs text-muted" data-ai-record-limit>기록 한도: 한 사람당 시간당 300건까지만 기록돼요. 이 한도는 AI 호출이나 지출을 막지 않아요. 넘은 호출은 집계에서 빠져 실제보다 적게 보일 수 있어요.</p>
        </>
      )}

      {admin && (
        <div className="mt-4 border-t border-line pt-3" data-ai-admin>
          <div className="mb-2 flex items-center gap-2">
            <h3 className="text-sm font-semibold">전체 사용자 합계 (앱 관리자 전용)</h3>
            <button className="rounded border border-line px-2 py-0.5 text-xs hover:bg-hover" onClick={async () => {
              const { data, error: e } = await sb.rpc("ai_usage_admin_summary", { p_days: 30 });
              setAdminRows(e ? [] : (data ?? []) as AdminRow[]);
            }}>불러오기</button>
          </div>
          <p className="mb-2 text-xs text-muted">모든 사용자의 날짜별 합계예요(위 ‘내 사용량’과 별개). 개별 호출이나 질문·답변 내용은 볼 수 없어요. 비용은 추정치이고, 시간당 300건 기록 한도를 넘은 호출은 빠져 있을 수 있어요.</p>
          {adminRows && (adminRows.length === 0 ? <div className="text-sm text-muted">기록 없음</div> : (
            <div className="max-h-72 overflow-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-muted"><th className="py-1 font-normal">날짜</th><th className="font-normal">사용자</th><th className="font-normal">호출</th><th className="font-normal">토큰</th><th className="text-right font-normal">추정 비용</th></tr></thead>
                <tbody>
                  {adminRows.map((r) => (
                    <tr key={r.day + r.user_id} className="border-t border-line" data-ai-admin-row={r.user_id} data-ai-admin-calls={r.calls}>
                      <td className="py-1">{r.day}</td><td>{r.display_name ?? r.user_id.slice(0, 8)}</td><td>{r.calls}</td>
                      <td>{tokens(Number(r.input_tokens) + Number(r.output_tokens))}</td>
                      <td className="text-right">{r.cost_usd == null ? "-" : usd(Number(r.cost_usd))}{est(r.estimated)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
