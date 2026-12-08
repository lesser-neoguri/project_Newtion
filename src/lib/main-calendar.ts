/**
 * Main calendar (one per user, table `calendar_events`) ↔ the calendar UI's CalEvent shape.
 * Pure functions only; the React store lives in components/blocks/main-calendar.tsx.
 *
 * Origin (`source`) and sync status (`syncState`) are separate on purpose:
 *   source    — where the event was created: newtion | google | ics
 *   syncState — where it stands with an external calendar: local | pending | synced | conflict | error | readonly
 */
import { isDate, isTime, lastDay, validateEvent, type CalEvent } from "./calendar.ts";
import { sanitizePlace } from "./map-links.ts";

export type EventSource = "newtion" | "google" | "ics";
export type SyncState = "local" | "pending" | "synced" | "conflict" | "error" | "readonly";

export interface MainEvent extends CalEvent {
  source: EventSource;
  syncState: SyncState;
  version: number;
}

export interface EventRow {
  id: string;
  calendar_id?: string;
  title: string;
  start_date: string;
  end_date: string;
  all_day: boolean;
  start_time: string | null;
  end_time: string | null;
  status: string;
  note: string | null;
  location_name?: string | null;
  location_address?: string | null;
  location_url?: string | null;
  source: string;
  sync_state: string;
  version: number;
}

/** Block data of a main-calendar block: only a reference, never event data. */
export interface MainCalendarRef { ref: string; owner: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function parseRef(raw: unknown): MainCalendarRef | null {
  const r = raw as Partial<MainCalendarRef> | null;
  return r && typeof r.ref === "string" && UUID.test(r.ref) && typeof r.owner === "string" && UUID.test(r.owner)
    ? { ref: r.ref, owner: r.owner } : null;
}

const hm = (t: string | null) => (t ? t.slice(0, 5) : undefined);
const SOURCES: EventSource[] = ["newtion", "google", "ics"];
const STATES: SyncState[] = ["local", "pending", "synced", "conflict", "error", "readonly"];

export function fromRow(r: EventRow): MainEvent | null {
  const e: MainEvent = {
    id: r.id,
    title: r.title,
    date: r.start_date,
    allDay: r.all_day,
    status: r.status === "tentative" ? "tentative" : "confirmed",
    source: SOURCES.includes(r.source as EventSource) ? (r.source as EventSource) : "newtion",
    syncState: STATES.includes(r.sync_state as SyncState) ? (r.sync_state as SyncState) : "local",
    version: r.version,
  };
  if (isDate(r.end_date) && r.end_date > r.start_date) e.endDate = r.end_date;
  if (!r.all_day) { e.start = hm(r.start_time); const end = hm(r.end_time); if (end) e.end = end; }
  if (r.note) e.note = r.note;
  const place = sanitizePlace({ name: r.location_name, address: r.location_address, url: r.location_url });
  if (place) e.place = place;
  return validateEvent(e) === null ? e : null;
}

/** Columns a client may write (origin/sync bookkeeping is server-only). */
export function toWritable(e: CalEvent) {
  return {
    title: e.title.trim(),
    start_date: e.date,
    end_date: lastDay(e),
    all_day: e.allDay,
    start_time: !e.allDay && isTime(e.start) ? e.start : null,
    end_time: !e.allDay && isTime(e.end) ? e.end : null,
    status: e.status,
    note: e.note?.trim() || null,
    // only allowlisted links survive sanitizePlace; the DB checks the same allowlist again
    ...placeColumns(e),
  };
}

export function placeColumns(e: Pick<CalEvent, "place">) {
  const p = sanitizePlace(e.place);
  return { location_name: p?.name ?? null, location_address: p?.address ?? null, location_url: p?.url ?? null };
}

/** Read-only in the app: subscribed feeds (ICS) can't be written back. */
export const isReadOnly = (e: Pick<MainEvent, "source" | "syncState">) => e.source === "ics" || e.syncState === "readonly";

/** Origin tag. iPhone Calendar showing a Google account is the same Google event → "Google". */
export function sourceTag(s: EventSource): { label: string; title: string } {
  switch (s) {
    case "google": return { label: "Google", title: "Google 캘린더 일정" };
    case "ics": return { label: "iCloud 구독", title: "구독(ICS) 일정 — 읽기 전용, 앱에서 수정하면 원본에 반영되지 않아요" };
    default: return { label: "Newtion", title: "이 앱에서 만든 일정" };
  }
}

/** Sync status, shown separately from the origin. Empty = nothing to say (not connected). */
export function syncLabel(s: SyncState): string {
  return { local: "", pending: "동기화 대기", synced: "동기화됨", conflict: "충돌 — 확인 필요", error: "동기화 오류", readonly: "읽기 전용" }[s];
}

/**
 * One list per calendar id, even when several blocks (or a re-import) deliver the same rows:
 * by id first, then by external identity.
 */
export function dedupeEvents<T extends { id: string }>(lists: T[][]): T[] {
  const seen = new Map<string, T>();
  for (const list of lists) for (const e of list) if (!seen.has(e.id)) seen.set(e.id, e);
  return [...seen.values()];
}
