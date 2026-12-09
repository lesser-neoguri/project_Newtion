"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, MapPin, Sparkles } from "lucide-react";
import {
  CALENDAR_DEFAULT, addMonths, eventsOn, isDate, lastDay, monthGrid, normalizeCalendar, timeLabel, todayIn, validateEvent,
  type CalEvent, type CalendarData,
} from "@/lib/calendar";
import {
  checkMapUrl, directionsUrl, openUrl, placeLabel, placeQuery, preferredProvider, previousPlaced, sanitizePlace, validatePlace,
  type MapProvider, type Place,
} from "@/lib/map-links";
import { insertMainEvent } from "@/lib/main-calendar-db";
import { DUPLICATE_MSG, SCHEDULE_MAX_TEXT, sameEvent, type Proposal } from "@/lib/schedule-ai";
import { useWorkspace } from "@/components/workspace-context";
import { Btn, Shell, uid, useBlockData, type AnyBlock, type AnyEditor } from "./common";

export { CALENDAR_DEFAULT };

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const MAX_CHIPS = 3;

type Draft = Omit<CalEvent, "id" | "place"> & { id?: string; place: { name: string; address: string; url: string }; target: string };

/** Where a new event is saved. The first one is the default. */
export interface CalendarTarget { id: string; label: string; hint: string }

const PROVIDER_NAME: Record<MapProvider, string> = { google: "Google 지도", apple: "Apple 지도" };
const fmtDate = (d: string) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8))}일 (${WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()]})`;

/** External map link: opens in a new tab, sends no referrer (page URL), nothing else. */
function MapA({ href, children, label }: { href: string; children: ReactNode; label?: string }) {
  return <a className="nb-cal-maplink" href={href} target="_blank" rel="noopener noreferrer external" referrerPolicy="no-referrer" aria-label={label}>{children}</a>;
}

export interface CalendarUIProps<E extends CalEvent> {
  id: string;
  icon: string;
  title: string;
  tz: string;
  initialMonth?: string;
  events: E[];
  editable: boolean;
  /** false = this event can't be edited here (e.g. a read-only subscription). */
  canEditEvent?: (e: E) => boolean;
  /** Save a new or changed event; return an error message to keep the form open. */
  onSave: (e: CalEvent, before: E | null, target: string) => Promise<string | null> | string | null;
  /** Calendars a NEW event can go to (first = default). Existing events stay where they are. */
  targets: CalendarTarget[];
  onRemove: (e: E) => Promise<string | null> | string | null;
  /** Origin / sync badges per event. */
  tags?: (e: E) => ReactNode;
  headerExtra?: ReactNode;
  footer?: ReactNode;
}

type AiItem = Proposal & { key: string; saved?: boolean };

/** Month view + day list + event form, shared by the page calendar and the main calendar. */
export function CalendarUI<E extends CalEvent>(p: CalendarUIProps<E>) {
  const { tz, events, editable } = p;
  const today = todayIn(tz);
  // Browsing months is per viewer, not saved (viewers can browse too).
  const [month, setMonth] = useState(p.initialMonth || today.slice(0, 7));
  const [picked, setPicked] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [before, setBefore] = useState<E | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The event as it will be saved, shown for confirmation first. */
  const [confirming, setConfirming] = useState<CalEvent | null>(null);
  const [provider, setProvider] = useState<MapProvider>("google");
  useEffect(() => { setProvider(preferredProvider(navigator.userAgent)); }, []);
  const providers: MapProvider[] = provider === "apple" ? ["apple", "google"] : ["google", "apple"];
  const canEdit = (e: E) => editable && (p.canEditEvent ? p.canEditEvent(e) : true);
  const { workspace } = useWorkspace();
  // AI suggestions: proposals only; each one goes through the normal form (time, calendar) and the confirm step.
  const [aiOpen, setAiOpen] = useState(false);
  const [aiText, setAiText] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState<string | null>(null);
  const [aiList, setAiList] = useState<AiItem[]>([]);
  const [fromAi, setFromAi] = useState<string | null>(null);

  const weeks = monthGrid(month);
  const [y, m] = month.split("-").map(Number);

  const noPlace = { name: "", address: "", url: "" };
  const openNew = (date: string) => {
    setErr(null); setConfirming(null); setBefore(null);
    setDraft({ title: "", date, allDay: true, status: "confirmed", place: noPlace, target: p.targets[0]?.id ?? "" });
  };
  const openEdit = (e: E) => {
    setErr(null); setConfirming(null); setPicked(e.date); setBefore(e);
    setDraft({ ...e, place: { name: e.place?.name ?? "", address: e.place?.address ?? "", url: e.place?.url ?? "" }, target: "" });
  };
  const close = () => { setDraft(null); setConfirming(null); setFromAi(null); };

  const askAi = async () => {
    const text = aiText.trim();
    if (!text || aiBusy) return;
    setAiBusy(true); setAiErr(null);
    try {
      const r = await fetch("/api/schedule-ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, tz, workspaceId: workspace?.id }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setAiErr(j.error ?? "AI 제안을 받지 못했어요."); return; }
      const list = (j.events ?? []) as Proposal[];
      setAiList(list.map((x, i) => ({ ...x, key: `${Date.now()}-${i}` })));
      if (!list.length) setAiErr("문장에서 일정을 찾지 못했어요. 날짜나 시간을 넣어 다시 적어 주세요.");
    } catch {
      setAiErr("AI 제안을 받지 못했어요. 연결을 확인해 주세요.");
    } finally { setAiBusy(false); }
  };
  const pickAi = (x: AiItem) => {
    setErr(null); setConfirming(null); setBefore(null); setFromAi(x.key);
    setPicked(x.date); setMonth(x.date.slice(0, 7));
    setDraft({
      title: x.title, date: x.date, allDay: x.allDay, status: x.status, place: noPlace, target: p.targets[0]?.id ?? "",
      ...(x.endDate ? { endDate: x.endDate } : {}), ...(x.allDay ? {} : { start: x.start, end: x.end }), ...(x.note ? { note: x.note } : {}),
    });
  };
  const urlProblem = draft?.place.url.trim() ? (() => { const c = checkMapUrl(draft.place.url); return c.ok ? null : c.reason; })() : null;

  /** Step 1: check the form and show what will be saved. */
  const review = () => {
    if (!draft || busy) return;
    const place: Place = { name: draft.place.name, address: draft.place.address, url: draft.place.url };
    const placeErr = validatePlace(place);
    if (placeErr) { setErr(placeErr); return; }
    const clean = sanitizePlace(place);
    const e: CalEvent = {
      id: draft.id ?? uid(),
      title: draft.title.trim(),
      date: draft.date,
      allDay: draft.allDay,
      status: draft.status,
      ...(draft.endDate && draft.endDate !== draft.date ? { endDate: draft.endDate } : {}),
      ...(!draft.allDay ? { start: draft.start, ...(draft.end ? { end: draft.end } : {}) } : {}),
      ...(draft.note?.trim() ? { note: draft.note.trim() } : {}),
      ...(clean ? { place: clean } : {}),
    };
    const problem = validateEvent(e);
    if (problem) { setErr(problem); return; }
    setErr(null);
    setConfirming(e);
  };

  /** Step 2: save exactly what was confirmed. */
  const save = async () => {
    if (!confirming || !draft || busy) return;
    setBusy(true);
    const failed = await p.onSave(confirming, before, before ? "" : draft.target);
    setBusy(false);
    if (failed) { setErr(failed); setConfirming(null); return; }
    if (fromAi) setAiList((l) => l.map((x) => (x.key === fromAi ? { ...x, saved: true } : x)));
    setPicked(confirming.date);
    setMonth(confirming.date.slice(0, 7));
    close();
  };
  const targetOf = (id: string) => p.targets.find((t) => t.id === id) ?? p.targets[0];

  const remove = async () => {
    if (!before || !confirm("이 일정을 삭제할까요?")) return;
    setBusy(true);
    const failed = await p.onRemove(before);
    setBusy(false);
    if (failed) { setErr(failed); return; }
    close();
  };

  const dayList = picked ? eventsOn(events, picked) as E[] : [];

  return (
    <Shell icon={p.icon} title={p.title} className="nb-cal" actions={
      <>{p.headerExtra}<span className="nb-cal-tz" title="일정 시간은 이 시간대 기준이에요">{tz}</span></>
    }>
      <div className="nb-cal-nav">
        <Btn title="이전 달" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft size={14} /></Btn>
        <span className="nb-cal-month">{y}년 {m}월</span>
        <Btn title="다음 달" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight size={14} /></Btn>
        <Btn onClick={() => { setMonth(today.slice(0, 7)); setPicked(today); }}>오늘</Btn>
        {editable && <span className="ml-auto flex gap-1">
          <Btn title="문장으로 적으면 AI가 일정을 제안해요. 저장 전에 시간과 캘린더를 확인해요." active={aiOpen} onClick={() => setAiOpen((v) => !v)}>
            <span data-ai-schedule className="inline-flex items-center gap-1"><Sparkles size={12} /> AI로 추가</span>
          </Btn>
          <Btn onClick={() => openNew(picked ?? today)}>+ 일정</Btn>
        </span>}
      </div>

      <div className="nb-cal-grid" role="grid" aria-label={`${y}년 ${m}월`}>
        {WEEK.map((w, i) => <div key={w} className={`nb-cal-wd ${i === 0 ? "nb-sun" : i === 6 ? "nb-sat" : ""}`}>{w}</div>)}
        {weeks.flat().map((date, i) => {
          const list = eventsOn(events, date) as E[];
          const out = date.slice(0, 7) !== month;
          return (
            <div key={date} role="gridcell" tabIndex={0} data-date={date}
              className={`nb-cal-day ${out ? "nb-out" : ""} ${date === today ? "nb-today" : ""} ${date === picked ? "nb-picked" : ""}`}
              onClick={() => setPicked(date)}
              onDoubleClick={() => editable && openNew(date)}
              onKeyDown={(e) => { if (e.key === "Enter") setPicked(date); }}>
              <span className={`nb-cal-num ${i % 7 === 0 ? "nb-sun" : i % 7 === 6 ? "nb-sat" : ""}`}>{Number(date.slice(8))}</span>
              {list.slice(0, MAX_CHIPS).map((e) => (
                <button key={e.id} type="button" className={`nb-cal-chip ${e.status === "tentative" ? "nb-tent" : ""} ${e.allDay ? "nb-allday" : ""}`}
                  title={`${e.status === "tentative" ? "[후보] " : ""}${e.title}`}
                  onClick={(ev) => { ev.stopPropagation(); if (canEdit(e)) openEdit(e); else setPicked(date); }}>
                  {!e.allDay && e.start && date === e.date && <span className="nb-cal-time">{e.start}</span>}
                  {e.title}
                </button>
              ))}
              {list.length > MAX_CHIPS && <span className="nb-cal-more">+{list.length - MAX_CHIPS}</span>}
            </div>
          );
        })}
      </div>

      {editable && aiOpen && !draft && (
        <section className="nb-cal-panel nb-cal-ai" aria-label="AI 일정 제안" data-ai-schedule-panel>
          <textarea className="nb-field" rows={2} maxLength={SCHEDULE_MAX_TEXT} aria-label="AI에게 일정 설명"
            placeholder="예: 다음 주 화요일 오후 3시~4시 합성 회의, 금요일 저녁 7시 모임 (후보)"
            value={aiText} onChange={(e) => setAiText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void askAi(); }} />
          <div className="nb-cal-form-row">
            <Btn active disabled={aiBusy || !aiText.trim()} onClick={() => void askAi()}><span data-ai-schedule-ask>{aiBusy ? "제안 받는 중…" : "제안 받기"}</span></Btn>
            <Btn onClick={() => { setAiOpen(false); setAiErr(null); }}>닫기</Btn>
          </div>
          <p className="nb-cal-hint">적은 문장과 오늘 날짜·시간대({tz})만 AI(Anthropic)에 보내요. 기존 일정·페이지 내용은 보내지 않아요. 제안은 저장되지 않고, 시간과 저장할 캘린더를 확인한 뒤에만 추가돼요.</p>
          {aiErr && <p className="nb-cal-err" role="alert">{aiErr}</p>}
          {aiList.map((x) => (
            <div key={x.key} className="nb-cal-ai-item" data-ai-proposal={x.title} data-ai-saved={x.saved ? "" : undefined}>
              <span className={`nb-cal-badge ${x.status === "tentative" ? "nb-tent" : ""}`}>{x.status === "tentative" ? "후보" : "확정"}</span>
              <span className="nb-cal-when">{fmtDate(x.date)}{x.endDate ? ` ~ ${fmtDate(x.endDate)}` : ""} · {x.allDay ? "종일" : `${timeLabel(x.start!)}${x.end ? ` – ${timeLabel(x.end)}` : ""}`}</span>
              <span className="nb-cal-title">{x.title}</span>
              <Btn disabled={!!x.saved} onClick={() => pickAi(x)}>{x.saved ? "추가됨" : "시간·캘린더 확인"}</Btn>
            </div>
          ))}
        </section>
      )}

      {picked && !draft && (
        <div className="nb-cal-panel">
          <div className="nb-cal-panel-head">
            <b>{Number(picked.slice(5, 7))}월 {Number(picked.slice(8))}일 ({WEEK[new Date(`${picked}T00:00:00Z`).getUTCDay()]})</b>
            {editable && <Btn onClick={() => openNew(picked)}>+ 이 날 일정</Btn>}
          </div>
          {dayList.length === 0 && <p className="nb-cal-empty">일정 없음</p>}
          {dayList.map((e) => {
            const prev = previousPlaced(events, e);
            const hasPlace = !!e.place;
            return (
            <div key={e.id} className="nb-cal-item" data-event={e.title}>
            <button type="button" className="nb-cal-row" disabled={!canEdit(e)} onClick={() => openEdit(e)}>
              <span className={`nb-cal-badge ${e.status === "tentative" ? "nb-tent" : ""}`}>{e.status === "tentative" ? "후보" : "확정"}</span>
              <span className="nb-cal-when">
                {e.allDay ? "종일" : `${timeLabel(e.start!)}${e.end ? ` – ${timeLabel(e.end)}` : ""}`}
                {lastDay(e) !== e.date && ` · ${e.date.slice(5)}~${lastDay(e).slice(5)}`}
              </span>
              <span className="nb-cal-title">{e.title}</span>
              {p.tags?.(e)}
              {e.note && <span className="nb-cal-note">{e.note}</span>}
              {hasPlace && <span className="nb-cal-place"><MapPin size={11} aria-hidden /> {placeLabel(e.place)}{e.place!.name && e.place!.address ? ` · ${e.place!.address}` : ""}</span>}
            </button>
            {hasPlace && (
              <div className="nb-cal-maps" aria-label="지도">
                {providers.map((pv) => { const u = openUrl(e.place, pv); return u && <MapA key={pv} href={u} label={`${PROVIDER_NAME[pv]}에서 열기`}>{PROVIDER_NAME[pv]}에서 열기</MapA>; })}
                {prev && directionsUrl(prev.place, e.place, providers[0]) && (
                  <span className="nb-cal-dir">
                    <span>이전 일정 ‘{placeLabel(prev.place)}’에서 길찾기:</span>
                    {providers.map((pv) => { const u = directionsUrl(prev.place, e.place, pv); return u && <MapA key={pv} href={u} label={`이전 일정 장소에서 길찾기 (${PROVIDER_NAME[pv]})`}>{pv === "google" ? "Google" : "Apple"}</MapA>; })}
                  </span>
                )}
              </div>
            )}
            </div>
            );
          })}
        </div>
      )}

      {draft && editable && !confirming && (
        <div className="nb-cal-panel nb-cal-form">
          {fromAi && <p className="nb-cal-hint" data-ai-draft>✨ AI 제안이에요. 날짜·시간과 저장할 캘린더를 확인해 주세요.</p>}
          <input className="nb-field" autoFocus placeholder="일정 제목" aria-label="일정 제목" value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) review();
              if (e.key === "Escape") close();
            }} />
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
                <input type="radio" name={`st-${p.id}`} checked={draft.status === s} onChange={() => setDraft({ ...draft, status: s })} />
                {s === "confirmed" ? "확정" : "후보"}
              </label>
            ))}
          </div>
          <textarea className="nb-field" rows={2} placeholder="메모 (선택)" value={draft.note ?? ""}
            onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
          <fieldset className="nb-cal-placebox">
            <legend><MapPin size={12} aria-hidden /> 장소 (선택)</legend>
            <input className="nb-field" placeholder="장소명 (예: 합성 카페)" aria-label="장소명" maxLength={100} value={draft.place.name}
              onChange={(e) => setDraft({ ...draft, place: { ...draft.place, name: e.target.value } })} />
            <input className="nb-field" placeholder="주소" aria-label="주소" maxLength={200} value={draft.place.address}
              onChange={(e) => setDraft({ ...draft, place: { ...draft.place, address: e.target.value } })} />
            <input className="nb-field" type="url" inputMode="url" placeholder="지도 링크 (Google 지도·Apple 지도 공유 링크)" aria-label="지도 링크"
              aria-invalid={!!urlProblem} value={draft.place.url}
              onChange={(e) => setDraft({ ...draft, place: { ...draft.place, url: e.target.value } })} />
            {urlProblem && <p className="nb-cal-err" role="alert" data-url-error>{urlProblem}</p>}
            <p className="nb-cal-hint">장소는 ‘지도에서 열기’를 누를 때만 지도 서비스로 전달돼요. 일정 제목·메모·내 위치는 보내지 않아요.</p>
          </fieldset>
          {!draft.id && p.targets.length > 1 && (
            <label className="nb-cal-target">저장할 캘린더
              <select className="nb-field" aria-label="저장할 캘린더" value={draft.target} onChange={(e) => setDraft({ ...draft, target: e.target.value })}>
                {p.targets.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </label>
          )}
          {err && <p className="nb-cal-err" role="alert">{err}</p>}
          <div className="nb-cal-form-row">
            <Btn onClick={review} active>다음: 확인</Btn>
            <Btn onClick={close}>취소</Btn>
            {draft.id && <span className="ml-auto"><Btn onClick={() => void remove()}>삭제</Btn></span>}
          </div>
          <p className="nb-cal-hint">시간은 {tz} 기준이에요.</p>
        </div>
      )}

      {draft && editable && confirming && (
        <section className="nb-cal-panel nb-cal-confirm" aria-label="저장 전 확인">
          <b>이대로 저장할까요?</b>
          <dl>
            <dt>제목</dt><dd>{confirming.title}{confirming.status === "tentative" ? " (후보)" : ""}</dd>
            <dt>날짜</dt><dd data-confirm="date">{fmtDate(confirming.date)}{lastDay(confirming) !== confirming.date ? ` ~ ${fmtDate(lastDay(confirming))}` : ""}</dd>
            <dt>시간</dt><dd data-confirm="time">{confirming.allDay ? "종일" : `${timeLabel(confirming.start!)}${confirming.end ? ` – ${timeLabel(confirming.end)}` : ""} (${tz})`}</dd>
            <dt>캘린더</dt><dd data-confirm="target">{before ? `${p.title} (기존 위치 유지)` : `${targetOf(draft.target)?.label ?? p.title}`}<small>{before ? "" : targetOf(draft.target)?.hint}</small></dd>
            <dt>장소</dt><dd data-confirm="place">{confirming.place
              ? <>{placeLabel(confirming.place)}{confirming.place.name && confirming.place.address ? ` · ${confirming.place.address}` : ""}
                  {confirming.place.url && <small>링크: {new URL(confirming.place.url).hostname}</small>}
                  {!placeQuery(confirming.place) && <small>장소명이 없어 길찾기에는 쓰이지 않아요.</small>}</>
              : "없음"}</dd>
          </dl>
          {err && <p className="nb-cal-err" role="alert">{err}</p>}
          <div className="nb-cal-form-row">
            <Btn onClick={() => void save()} active>{busy ? "저장 중…" : "저장"}</Btn>
            <Btn onClick={() => setConfirming(null)}>고치기</Btn>
          </div>
        </section>
      )}
      {p.footer}
    </Shell>
  );
}

/**
 * Page calendar ("sub" calendar): events are stored in the block (the page's own content), so they
 * follow the page's access rules exactly, and they are never synced to an external calendar.
 */
const SUB_TARGETS: CalendarTarget[] = [
  { id: "main", label: "내 메인 캘린더", hint: "나만 보기 · 모든 메인 캘린더 블록에 표시돼요. 이 페이지 캘린더에는 나오지 않아요." },
  { id: "page", label: "이 페이지 캘린더", hint: "이 페이지를 볼 수 있는 사람에게 보여요 · 외부 캘린더와 동기화하지 않아요." },
];

export function CalendarView({ block, editor }: { block: AnyBlock; editor: AnyEditor }) {
  const [raw, set, editable] = useBlockData<CalendarData>(block, editor, CALENDAR_DEFAULT);
  const data = useMemo(() => normalizeCalendar(raw), [raw]);
  const { sb } = useWorkspace();
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <CalendarUI id={block.id} icon="📅" title="캘린더" tz={data.tz} initialMonth={data.month} events={data.events} editable={editable}
      targets={SUB_TARGETS}
      onSave={async (e, before, target) => {
        setNotice(null);
        if (!before && target === "main") {
          // My own main calendar (owner-only RLS). Nothing is written into this page.
          const { data: cal, error } = await sb.rpc("ensure_main_calendar");
          if (error || !cal) return `메인 캘린더에 저장하지 못했어요: ${error?.message ?? "캘린더 없음"}`;
          const failed = await insertMainEvent(sb, cal as string, e);
          if (failed) return failed === DUPLICATE_MSG ? `${failed} (내 메인 캘린더)` : `메인 캘린더에 ${failed}`;
          setNotice(`‘${e.title}’을(를) 내 메인 캘린더에 저장했어요. 메인 캘린더 블록에서 볼 수 있어요.`);
          return null;
        }
        if (!before && data.events.some((x) => sameEvent(x, e))) return DUPLICATE_MSG;
        set((d) => {
          const cur = normalizeCalendar(d);
          const exists = cur.events.some((x) => x.id === e.id);
          return { ...cur, events: exists ? cur.events.map((x) => (x.id === e.id ? e : x)) : [...cur.events, e] };
        });
        return null;
      }}
      onRemove={(e) => {
        set((d) => { const cur = normalizeCalendar(d); return { ...cur, events: cur.events.filter((x) => x.id !== e.id) }; });
        return null;
      }}
      footer={<>
        {notice && <p className="nb-cal-hint nb-cal-notice" role="status">{notice}</p>}
        <p className="nb-cal-hint nb-cal-scope">이 페이지 전용 캘린더 · 외부 캘린더와 동기화하지 않아요</p>
      </>} />
  );
}
