"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Lock } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import type { CalEvent } from "@/lib/calendar";
import {
  fromRow, isReadOnly, parseRef, sourceTag, syncLabel, toWritable, type EventRow, type MainEvent,
} from "@/lib/main-calendar";
import { CalendarUI } from "./calendar";
import { Shell, useBlockData, type AnyBlock, type AnyEditor } from "./common";

/**
 * Main calendar block: the block stores only {ref, owner}. Every main block of a user points at the
 * same calendar id, so they all show the same events. Only the owner can read the events (RLS);
 * everyone else sees a locked placeholder, never titles or times.
 */

type State =
  | { status: "loading" }
  | { status: "hidden" }
  | { status: "error"; message: string }
  | { status: "ready"; tz: string; events: MainEvent[] };

interface Entry { state: State; subs: Set<() => void>; users: number; stop?: () => void }
const entries = new Map<string, Entry>();

function entry(ref: string): Entry {
  let e = entries.get(ref);
  if (!e) { e = { state: { status: "loading" }, subs: new Set(), users: 0 }; entries.set(ref, e); }
  return e;
}
function publish(ref: string, state: State) {
  const e = entry(ref);
  e.state = state;
  e.subs.forEach((f) => f());
}

async function load(sb: SupabaseClient, ref: string) {
  const { data: cal, error } = await sb.from("calendars").select("id, tz").eq("id", ref).maybeSingle();
  if (error) return publish(ref, { status: "error", message: error.message });
  if (!cal) return publish(ref, { status: "hidden" }); // not mine (or gone): reveal nothing
  const { data, error: e2 } = await sb.from("calendar_events")
    .select("id, title, start_date, end_date, all_day, start_time, end_time, status, note, location_name, location_address, location_url, source, sync_state, version")
    .eq("calendar_id", ref).order("start_date");
  if (e2) return publish(ref, { status: "error", message: e2.message });
  const events = (data as EventRow[]).map(fromRow).filter((x): x is MainEvent => !!x);
  publish(ref, { status: "ready", tz: cal.tz, events });
}

/** One shared store (and one realtime subscription) per calendar id, however many blocks show it. */
function useMainCalendar(sb: SupabaseClient, ref: string | null) {
  useEffect(() => {
    if (!ref) return;
    const e = entry(ref);
    e.users++;
    if (e.users === 1) {
      void load(sb, ref);
      const ch = sb.channel(`mcal:${ref}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "calendar_events", filter: `calendar_id=eq.${ref}` }, () => void load(sb, ref))
        .subscribe();
      e.stop = () => void sb.removeChannel(ch);
    }
    return () => {
      e.users--;
      if (e.users === 0) { e.stop?.(); entries.delete(ref); }
    };
  }, [sb, ref]);
  return useSyncExternalStore(
    (f) => { if (!ref) return () => {}; const e = entry(ref); e.subs.add(f); return () => e.subs.delete(f); },
    // Snapshots must be stable objects, or React re-renders forever (a block without a ref).
    () => (ref ? entry(ref).state : HIDDEN),
    () => LOADING,
  );
}

const HIDDEN = { status: "hidden" } as State;
const LOADING = { status: "loading" } as State;

export function MainCalendarView({ block, editor }: { block: AnyBlock; editor: AnyEditor }) {
  const [raw] = useBlockData<Record<string, string>>(block, editor, {});
  const parsed = parseRef(raw);
  const { sb, me, members } = useWorkspace();
  const state = useMainCalendar(sb, parsed?.ref ?? null);
  const [notice, setNotice] = useState<string | null>(null);
  const ownerName = members.find((m) => m.user_id === parsed?.owner)?.profile.display_name ?? "다른 사용자";
  const mine = parsed?.owner === me.id;

  if (!parsed || state.status === "hidden") {
    return (
      <Shell icon="🗓️" title="메인 캘린더" className="nb-cal nb-cal-locked">
        <div className="nb-cal-lock" role="note">
          <Lock size={14} />
          <span>{!parsed ? "캘린더를 찾을 수 없어요." : mine ? "메인 캘린더를 불러올 수 없어요." : `${ownerName}님의 메인 캘린더예요. 일정은 본인에게만 보여요.`}</span>
        </div>
      </Shell>
    );
  }
  if (state.status === "loading") return <Shell icon="🗓️" title="메인 캘린더" className="nb-cal"><p className="nb-cal-empty">불러오는 중…</p></Shell>;
  if (state.status === "error") return <Shell icon="🗓️" title="메인 캘린더" className="nb-cal"><p className="nb-cal-err">{state.message}</p></Shell>;

  const ref = parsed.ref;
  const done = (msg: string | null) => { if (!msg) void load(sb, ref); return msg; };

  const onSave = async (e: CalEvent, before: MainEvent | null): Promise<string | null> => {
    setNotice(null);
    if (!before) {
      const { error } = await sb.from("calendar_events").insert({ calendar_id: ref, ...toWritable(e) });
      return done(error ? `저장하지 못했어요: ${error.message}` : null);
    }
    // Only if nobody changed it since we loaded it (another tab, another block, a later sync).
    const { data, error } = await sb.from("calendar_events").update(toWritable(e))
      .eq("id", before.id).eq("version", before.version).select("id");
    if (error) return `저장하지 못했어요: ${error.message}`;
    if (!data?.length) { void load(sb, ref); return "다른 곳에서 먼저 바뀌었어요. 최신 내용을 불러왔으니 다시 확인해 주세요."; }
    return done(null);
  };
  const onRemove = async (e: MainEvent): Promise<string | null> => {
    const { data, error } = await sb.from("calendar_events").delete().eq("id", e.id).eq("version", e.version).select("id");
    if (error) return `삭제하지 못했어요: ${error.message}`;
    if (!data?.length) { void load(sb, ref); return "다른 곳에서 먼저 바뀌었어요. 다시 확인해 주세요."; }
    return done(null);
  };

  return (
    <CalendarUI<MainEvent> id={block.id} icon="🗓️" title="메인 캘린더" tz={state.tz} events={state.events}
      editable={mine}
      targets={[{ id: "main", label: "메인 캘린더", hint: "나만 보기 · 모든 메인 캘린더 블록에 표시돼요." }]}
      canEditEvent={(e) => !isReadOnly(e)}
      onSave={onSave} onRemove={onRemove}
      headerExtra={<span className="nb-cal-private" title="이 블록의 일정은 나에게만 보여요. 페이지를 공유해도 다른 사람에게는 잠긴 자리만 보여요."><Lock size={11} /> 나만 보기</span>}
      tags={(e) => {
        const s = sourceTag(e.source);
        const sync = syncLabel(e.syncState);
        return (
          <span className="nb-cal-tags">
            <span className={`nb-cal-tag nb-src-${e.source}`} title={s.title}>{s.label}</span>
            {sync && e.syncState !== "readonly" && <span className={`nb-cal-tag nb-sync-${e.syncState}`}>{sync}</span>}
          </span>
        );
      }}
      footer={notice ? <p className="nb-cal-hint">{notice}</p> : <p className="nb-cal-hint nb-cal-scope">메인 캘린더 · 모든 메인 캘린더 블록이 같은 일정을 보여요</p>} />
  );
}
