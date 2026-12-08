"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  CALENDAR_DEFAULT, addMonths, eventsOn, isDate, lastDay, monthGrid, normalizeCalendar, timeLabel, todayIn, validateEvent,
  type CalEvent, type CalendarData,
} from "@/lib/calendar";
import { Btn, Shell, uid, useBlockData, type AnyBlock, type AnyEditor } from "./common";

export { CALENDAR_DEFAULT };

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const MAX_CHIPS = 3;

type Draft = Omit<CalEvent, "id"> & { id?: string };

/**
 * Month calendar inside a page. Events are stored in the block (the page's own content), so they
 * follow the page's access rules exactly: only members of the workspace can read them, only
 * editors can change them.
 */
export function CalendarView({ block, editor }: { block: AnyBlock; editor: AnyEditor }) {
  const [raw, set, editable] = useBlockData<CalendarData>(block, editor, CALENDAR_DEFAULT);
  const data = useMemo(() => normalizeCalendar(raw), [raw]);
  const today = todayIn(data.tz);
  // Browsing months is per viewer, not saved (viewers can browse too).
  const [month, setMonth] = useState(data.month || today.slice(0, 7));
  const [picked, setPicked] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const weeks = monthGrid(month);
  const [y, m] = month.split("-").map(Number);

  const openNew = (date: string) => {
    setErr(null);
    setDraft({ title: "", date, allDay: true, status: "confirmed" });
  };
  const openEdit = (e: CalEvent) => { setErr(null); setPicked(e.date); setDraft({ ...e }); };

  const save = () => {
    if (!draft) return;
    const e: CalEvent = {
      id: draft.id ?? uid(),
      title: draft.title.trim(),
      date: draft.date,
      allDay: draft.allDay,
      status: draft.status,
      ...(draft.endDate && draft.endDate !== draft.date ? { endDate: draft.endDate } : {}),
      ...(!draft.allDay ? { start: draft.start, ...(draft.end ? { end: draft.end } : {}) } : {}),
      ...(draft.note?.trim() ? { note: draft.note.trim() } : {}),
    };
    const problem = validateEvent(e);
    if (problem) { setErr(problem); return; }
    set((d) => {
      const cur = normalizeCalendar(d);
      const exists = cur.events.some((x) => x.id === e.id);
      return { ...cur, events: exists ? cur.events.map((x) => (x.id === e.id ? e : x)) : [...cur.events, e] };
    });
    setPicked(e.date);
    setMonth(e.date.slice(0, 7));
    setDraft(null);
  };

  const remove = (id: string) => {
    if (!confirm("이 일정을 삭제할까요?")) return;
    set((d) => { const cur = normalizeCalendar(d); return { ...cur, events: cur.events.filter((x) => x.id !== id) }; });
    setDraft(null);
  };

  const dayList = picked ? eventsOn(data.events, picked) : [];

  return (
    <Shell icon="📅" title="캘린더" className="nb-cal" actions={
      <span className="nb-cal-tz" title="일정 시간은 이 시간대 기준이에요">{data.tz}</span>
    }>
      <div className="nb-cal-nav">
        <Btn title="이전 달" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft size={14} /></Btn>
        <span className="nb-cal-month">{y}년 {m}월</span>
        <Btn title="다음 달" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight size={14} /></Btn>
        <Btn onClick={() => { setMonth(today.slice(0, 7)); setPicked(today); }}>오늘</Btn>
        {editable && <span className="ml-auto"><Btn onClick={() => openNew(picked ?? today)}>+ 일정</Btn></span>}
      </div>

      <div className="nb-cal-grid" role="grid" aria-label={`${y}년 ${m}월`}>
        {WEEK.map((w, i) => <div key={w} className={`nb-cal-wd ${i === 0 ? "nb-sun" : i === 6 ? "nb-sat" : ""}`}>{w}</div>)}
        {weeks.flat().map((date, i) => {
          const list = eventsOn(data.events, date);
          const out = date.slice(0, 7) !== month;
          return (
            <div key={date} role="gridcell" tabIndex={0}
              className={`nb-cal-day ${out ? "nb-out" : ""} ${date === today ? "nb-today" : ""} ${date === picked ? "nb-picked" : ""}`}
              onClick={() => setPicked(date)}
              onDoubleClick={() => editable && openNew(date)}
              onKeyDown={(e) => { if (e.key === "Enter") setPicked(date); }}>
              <span className={`nb-cal-num ${i % 7 === 0 ? "nb-sun" : i % 7 === 6 ? "nb-sat" : ""}`}>{Number(date.slice(8))}</span>
              {list.slice(0, MAX_CHIPS).map((e) => (
                <button key={e.id} type="button" className={`nb-cal-chip ${e.status === "tentative" ? "nb-tent" : ""} ${e.allDay ? "nb-allday" : ""}`}
                  title={`${e.status === "tentative" ? "[후보] " : ""}${e.title}`}
                  onClick={(ev) => { ev.stopPropagation(); if (editable) openEdit(e); else setPicked(date); }}>
                  {!e.allDay && e.start && date === e.date && <span className="nb-cal-time">{e.start}</span>}
                  {e.title}
                </button>
              ))}
              {list.length > MAX_CHIPS && <span className="nb-cal-more">+{list.length - MAX_CHIPS}</span>}
            </div>
          );
        })}
      </div>

      {picked && !draft && (
        <div className="nb-cal-panel">
          <div className="nb-cal-panel-head">
            <b>{Number(picked.slice(5, 7))}월 {Number(picked.slice(8))}일 ({WEEK[new Date(`${picked}T00:00:00Z`).getUTCDay()]})</b>
            {editable && <Btn onClick={() => openNew(picked)}>+ 이 날 일정</Btn>}
          </div>
          {dayList.length === 0 && <p className="nb-cal-empty">일정 없음</p>}
          {dayList.map((e) => (
            <button key={e.id} type="button" className="nb-cal-row" disabled={!editable} onClick={() => openEdit(e)}>
              <span className={`nb-cal-badge ${e.status === "tentative" ? "nb-tent" : ""}`}>{e.status === "tentative" ? "후보" : "확정"}</span>
              <span className="nb-cal-when">
                {e.allDay ? "종일" : `${timeLabel(e.start!)}${e.end ? ` – ${timeLabel(e.end)}` : ""}`}
                {lastDay(e) !== e.date && ` · ${e.date.slice(5)}~${lastDay(e).slice(5)}`}
              </span>
              <span className="nb-cal-title">{e.title}</span>
              {e.note && <span className="nb-cal-note">{e.note}</span>}
            </button>
          ))}
        </div>
      )}

      {draft && editable && (
        <div className="nb-cal-panel nb-cal-form">
          <input className="nb-field" autoFocus placeholder="일정 제목" value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setDraft(null); }} />
          <div className="nb-cal-form-row">
            <label>날짜 <input type="date" className="nb-field" value={draft.date}
              onChange={(e) => setDraft({ ...draft, date: e.target.value })} /></label>
            <label>종료일 <input type="date" className="nb-field" value={draft.endDate ?? ""} min={isDate(draft.date) ? draft.date : undefined}
              onChange={(e) => setDraft({ ...draft, endDate: e.target.value || undefined })} /></label>
          </div>
          <div className="nb-cal-form-row">
            <label className="nb-cal-check"><input type="checkbox" checked={draft.allDay}
              onChange={(e) => setDraft({ ...draft, allDay: e.target.checked, start: draft.start ?? "09:00", end: draft.end ?? "10:00" })} /> 종일 (날짜만)</label>
            {!draft.allDay && (
              <>
                <label>시작 <input type="time" className="nb-field" value={draft.start ?? ""} onChange={(e) => setDraft({ ...draft, start: e.target.value })} /></label>
                <label>종료 <input type="time" className="nb-field" value={draft.end ?? ""} onChange={(e) => setDraft({ ...draft, end: e.target.value })} /></label>
              </>
            )}
          </div>
          <div className="nb-cal-form-row" role="radiogroup" aria-label="상태">
            {(["confirmed", "tentative"] as const).map((s) => (
              <label key={s} className="nb-cal-check">
                <input type="radio" name={`st-${block.id}`} checked={draft.status === s} onChange={() => setDraft({ ...draft, status: s })} />
                {s === "confirmed" ? "확정" : "후보"}
              </label>
            ))}
          </div>
          <textarea className="nb-field" rows={2} placeholder="메모 (선택)" value={draft.note ?? ""}
            onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          {err && <p className="nb-cal-err">{err}</p>}
          <div className="nb-cal-form-row">
            <Btn onClick={save} active>{draft.id ? "저장" : "추가"}</Btn>
            <Btn onClick={() => setDraft(null)}>취소</Btn>
            {draft.id && <span className="ml-auto"><Btn onClick={() => remove(draft.id!)}>삭제</Btn></span>}
          </div>
          <p className="nb-cal-hint">시간은 {data.tz} 기준이에요.</p>
        </div>
      )}
    </Shell>
  );
}
