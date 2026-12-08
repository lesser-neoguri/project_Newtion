"use client";

import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { useWorkspace } from "./workspace-context";
import { Avatar } from "./ui";
import { actorLabel, describe, relTime, type ProgressEntry } from "@/lib/progress";
import type { DbSchema } from "@/lib/types";

/**
 * A card's progress log: separate from the card itself (title/properties/body are the current
 * state; this is the history). Append-only — entries can't be edited or deleted. Status, assignee,
 * due date and other choice changes are recorded by the server; editors can add notes.
 */
export function ProgressLog({ rowId, workspaceId, schema, canEdit }: { rowId: string; workspaceId: string; schema: DbSchema; canEdit: boolean }) {
  const { sb, members } = useWorkspace();
  const [entries, setEntries] = useState<ProgressEntry[] | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const nameOf = (id: string) => members.find((m) => m.user_id === id)?.profile.display_name ?? "알 수 없음";

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const { data, error } = await sb.from("row_progress").select("*").eq("row_id", rowId)
        .order("created_at", { ascending: false }).limit(200);
      if (!alive) return;
      if (error) setErr(error.message); else setEntries(data as ProgressEntry[]);
    };
    void load();
    const ch = sb.channel(`progress:${rowId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "row_progress", filter: `row_id=eq.${rowId}` }, (p) => {
        const e = p.new as ProgressEntry;
        setEntries((prev) => (prev && !prev.some((x) => x.id === e.id) ? [e, ...prev] : prev));
      })
      .subscribe();
    return () => { alive = false; void sb.removeChannel(ch); };
  }, [sb, rowId]);

  const add = async () => {
    const body = note.trim();
    if (!body || busy) return;
    setBusy(true); setErr(null);
    const { data, error } = await sb.from("row_progress").insert({ workspace_id: workspaceId, row_id: rowId, kind: "note", body }).select("*").single();
    setBusy(false);
    if (error) { setErr(`기록하지 못했어요: ${error.message}`); return; }
    setNote("");
    setEntries((prev) => (prev && !prev.some((x) => x.id === data.id) ? [data as ProgressEntry, ...prev] : prev));
  };

  return (
    <section className="mb-6 rounded-lg border border-line p-3" aria-label="진행 기록">
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium">
        <span className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap"><History size={14} /> 진행 기록</span>
        <span className="text-xs font-normal text-muted">카드 내용과 따로 쌓이는 기록 · 고치거나 지울 수 없어요</span>
      </div>
      {canEdit && (
        <div className="mb-3 flex gap-2">
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={1} maxLength={2000}
            placeholder="진행 상황 남기기 (예: 초안 끝, 검토 요청)" aria-label="진행 기록 입력"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); void add(); }
            }}
            className="min-h-[34px] flex-1 resize-y rounded-md border border-line bg-transparent px-2 py-1.5 text-sm outline-none focus:border-accent" />
          <button onClick={() => void add()} disabled={!note.trim() || busy}
            className="shrink-0 rounded-md bg-accent px-3 text-sm text-white disabled:opacity-40">기록</button>
        </div>
      )}
      {err && <p className="mb-2 text-xs text-red-500" role="alert">{err}</p>}
      {entries === null ? <p className="text-xs text-muted">불러오는 중…</p> : entries.length === 0 ? (
        <p className="text-xs text-muted">아직 기록이 없어요. 상태·담당·기한을 바꾸면 자동으로 남아요.</p>
      ) : (
        <ol className="space-y-2">
          {entries.map((e) => {
            const m = members.find((x) => x.user_id === e.author_id);
            return (
              <li key={e.id} className="flex gap-2 text-sm" data-kind={e.kind}>
                <span className="mt-0.5 shrink-0"><Avatar profile={m?.profile} size={18} /></span>
                <div className="min-w-0">
                  <div className="text-xs text-muted">
                    <b className="font-medium text-foreground">{actorLabel(e, nameOf)}</b> · <time dateTime={e.created_at} title={new Date(e.created_at).toLocaleString("ko-KR")}>{relTime(e.created_at)}</time>
                  </div>
                  <div className={e.kind === "note" ? "whitespace-pre-wrap break-words" : "text-muted"}>{describe(e, schema, nameOf)}</div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
