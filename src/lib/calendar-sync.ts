/**
 * External calendar adapters — pure functions, no network, no credentials.
 *
 * What exists: mapping between Google Calendar API v3 events and main-calendar rows, a sync PLAN
 * (what to insert/update/delete/push, with de-duplication and conflict rules), and a read-only ICS
 * parser. What does NOT exist yet: OAuth, tokens, HTTP calls, a scheduled job. Those need a Google
 * Cloud OAuth client + consent (see docs/workspace-revamp.md §6) and run server-side only.
 *
 * Rules
 * - Only the user's MAIN calendar syncs. Page ("sub") calendars live in page content and never sync.
 * - Only confirmed (확정) app events are pushed; tentative (후보) ones stay in the app.
 * - Origin (`source`) never changes because of a sync; sync status is tracked separately.
 * - Events from Google stay tagged Google even when edited in the app (iPhone Calendar showing a
 *   Google account shows these same Google events).
 * - ICS (e.g. an iCloud public/subscription link) is read-only: parsed and shown, never written back.
 */
import { addDays, isDate } from "./calendar.ts";

// ---------------------------------------------------------------- Google event shape (subset of v3)
export interface GoogleEvent {
  id: string;
  etag: string;
  status?: "confirmed" | "tentative" | "cancelled";
  summary?: string;
  description?: string;
  start?: { date?: string; dateTime?: string; timeZone?: string };
  end?: { date?: string; dateTime?: string; timeZone?: string };
  recurringEventId?: string;
  extendedProperties?: { private?: Record<string, string> };
  updated?: string;
}

/** Fields of a calendar_events row the adapters read/write. */
export interface SyncRow {
  id: string;
  title: string;
  start_date: string;
  end_date: string;
  all_day: boolean;
  start_time: string | null;
  end_time: string | null;
  status: "confirmed" | "tentative";
  note: string | null;
  source: "newtion" | "google" | "ics";
  sync_state: "local" | "pending" | "synced" | "conflict" | "error" | "readonly";
  external_id: string | null;
  external_etag: string | null;
}

export type EventFields = Pick<SyncRow, "title" | "start_date" | "end_date" | "all_day" | "start_time" | "end_time" | "status" | "note">;

/** Wall-clock date + HH:MM of an instant in a time zone. */
export function wallClock(iso: string, tz: string): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(iso)).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** Google → row fields in the calendar's zone. null = can't be represented (skipped, counted). */
export function fromGoogle(g: GoogleEvent, tz: string): EventFields | null {
  const title = (g.summary ?? "").trim() || "(제목 없음)";
  const status = g.status === "tentative" ? "tentative" : "confirmed";
  const note = g.description?.trim() ? g.description.trim().slice(0, 2000) : null;
  if (g.start?.date && g.end?.date && isDate(g.start.date) && isDate(g.end.date)) {
    // Google all-day end is exclusive; rows store the last day inclusive.
    const last = addDays(g.end.date, -1);
    return { title, start_date: g.start.date, end_date: last < g.start.date ? g.start.date : last, all_day: true, start_time: null, end_time: null, status, note };
  }
  if (g.start?.dateTime && g.end?.dateTime) {
    const s = wallClock(g.start.dateTime, tz), e = wallClock(g.end.dateTime, tz);
    if (e.date < s.date) return null;
    return { title, start_date: s.date, end_date: e.date, all_day: false, start_time: s.time, end_time: e.time, status, note };
  }
  return null;
}

/** Row → Google body. Wall-clock times + timeZone, so Google keeps the same local times. */
export function toGoogle(r: SyncRow, tz: string): Omit<GoogleEvent, "id" | "etag"> {
  const base = {
    summary: r.title,
    ...(r.note ? { description: r.note } : {}),
    extendedProperties: { private: { newtionId: r.id } },
  };
  if (r.all_day) return { ...base, start: { date: r.start_date }, end: { date: addDays(r.end_date, 1) } };
  const end = r.end_time ?? r.start_time!;
  return {
    ...base,
    start: { dateTime: `${r.start_date}T${r.start_time!.slice(0, 5)}:00`, timeZone: tz },
    end: { dateTime: `${r.end_date}T${end.slice(0, 5)}:00`, timeZone: tz },
  };
}

// ---------------------------------------------------------------- sync plan
export type SyncAction =
  | { kind: "insertLocal"; external_id: string; etag: string; fields: EventFields }
  | { kind: "updateLocal"; id: string; etag: string; fields: EventFields }
  | { kind: "linkLocal"; id: string; external_id: string; etag: string }
  | { kind: "deleteLocal"; id: string }
  | { kind: "pushInsert"; id: string; body: Omit<GoogleEvent, "id" | "etag"> }
  | { kind: "pushUpdate"; id: string; external_id: string; ifMatch: string; body: Omit<GoogleEvent, "id" | "etag"> }
  | { kind: "conflict"; id: string; reason: string };

export interface SyncPlan { actions: SyncAction[]; skipped: { id: string; reason: string }[] }

/**
 * Decide what to do, given the main calendar's rows and a page of Google events.
 * `full` = the remote list is complete (a full listing, not an incremental syncToken page), so a
 * linked row missing from it was deleted remotely.
 */
export function planGoogleSync(rows: SyncRow[], remote: GoogleEvent[], tz: string, full: boolean): SyncPlan {
  const actions: SyncAction[] = [];
  const skipped: SyncPlan["skipped"] = [];
  const byExt = new Map(rows.filter((r) => r.external_id && r.source !== "ics").map((r) => [r.external_id!, r]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const seen = new Set<string>();
  const handled = new Set<string>();

  for (const g of remote) {
    if (seen.has(g.id)) continue; // same event twice in one listing → once
    seen.add(g.id);
    const local = byExt.get(g.id);
    if (!local) {
      // pushed earlier, but we never stored the Google id (crash after insert) → link, don't duplicate
      const nid = g.extendedProperties?.private?.newtionId;
      const mine = nid ? byId.get(nid) : undefined;
      if (mine && !mine.external_id && mine.source === "newtion") {
        actions.push({ kind: "linkLocal", id: mine.id, external_id: g.id, etag: g.etag });
        handled.add(mine.id);
        continue;
      }
    }
    if (g.status === "cancelled") {
      if (local) {
        handled.add(local.id);
        actions.push(local.sync_state === "pending"
          ? { kind: "conflict", id: local.id, reason: "Google에서 삭제됐지만 앱에서 수정함" }
          : { kind: "deleteLocal", id: local.id });
      }
      continue;
    }
    const fields = fromGoogle(g, tz);
    if (!fields) { skipped.push({ id: g.id, reason: "표현할 수 없는 시간 형식" }); continue; }
    if (!local) { actions.push({ kind: "insertLocal", external_id: g.id, etag: g.etag, fields }); continue; }
    handled.add(local.id);
    const remoteChanged = g.etag !== local.external_etag;
    if (local.sync_state === "pending") {
      actions.push(remoteChanged
        ? { kind: "conflict", id: local.id, reason: "양쪽에서 모두 수정함" }
        : { kind: "pushUpdate", id: local.id, external_id: g.id, ifMatch: g.etag, body: toGoogle(local, tz) });
    } else if (remoteChanged) {
      actions.push({ kind: "updateLocal", id: local.id, etag: g.etag, fields });
    }
  }

  for (const r of rows) {
    if (handled.has(r.id) || r.source === "ics") continue;
    if (r.external_id) {
      if (full && !seen.has(r.external_id)) {
        actions.push(r.sync_state === "pending"
          ? { kind: "conflict", id: r.id, reason: "Google에서 삭제됐지만 앱에서 수정함" }
          : { kind: "deleteLocal", id: r.id });
      } else if (r.sync_state === "pending" && !seen.has(r.external_id)) {
        // not in this incremental page: push with the etag we last saw (412 → conflict)
        actions.push({ kind: "pushUpdate", id: r.id, external_id: r.external_id, ifMatch: r.external_etag ?? "*", body: toGoogle(r, tz) });
      }
      continue;
    }
    if (r.source !== "newtion") continue;
    if (r.status !== "confirmed") { skipped.push({ id: r.id, reason: "후보 일정은 동기화하지 않음" }); continue; }
    actions.push({ kind: "pushInsert", id: r.id, body: toGoogle(r, tz) });
  }
  return { actions, skipped };
}

/** After a push: Google's answer → what to store. 412 = changed on Google meanwhile → conflict. */
export function pushOutcome(status: number, ev?: Pick<GoogleEvent, "id" | "etag">):
  { sync_state: "synced"; external_id: string; external_etag: string } | { sync_state: "conflict" | "error" } {
  if (status >= 200 && status < 300 && ev) return { sync_state: "synced", external_id: ev.id, external_etag: ev.etag };
  if (status === 412) return { sync_state: "conflict" };
  return { sync_state: "error" };
}

// ---------------------------------------------------------------- ICS (read-only)
export interface IcsEvent { uid: string; fields: EventFields; recurring: boolean }

function unfold(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n").filter(Boolean);
}
const unescapeText = (s: string) => s.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");

function icsInstant(value: string, params: Record<string, string>, tz: string): { date: string; time: string | null } | null {
  if (params.VALUE === "DATE" || /^\d{8}$/.test(value)) {
    const d = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
    return isDate(d) ? { date: d, time: null } : null;
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(value);
  if (!m) return null;
  const local = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  if (m[7] === "Z") { const w = wallClock(`${local}Z`, tz); return { date: w.date, time: w.time }; }
  const from = params.TZID;
  if (!from || from === tz) return { date: local.slice(0, 10), time: local.slice(11, 16) };
  // floating time in another zone: find the UTC instant whose wall clock in `from` equals `local`
  const guess = new Date(`${local}Z`).getTime();
  const w = wallClock(new Date(guess).toISOString(), from);
  const shift = new Date(`${w.date}T${w.time}:00Z`).getTime() - guess;
  const out = wallClock(new Date(guess - shift).toISOString(), tz);
  return { date: out.date, time: out.time };
}

/**
 * Parse VEVENTs into read-only rows (source "ics", sync_state "readonly", external_id = UID).
 * Recurring events: only the first occurrence is shown and they are flagged (no expansion yet).
 */
export function parseIcs(text: string, tz: string): { events: IcsEvent[]; skipped: number } {
  const events: IcsEvent[] = [];
  let skipped = 0;
  let cur: Record<string, { value: string; params: Record<string, string> }> | null = null;
  for (const line of unfold(text)) {
    if (line === "BEGIN:VEVENT") { cur = {}; continue; }
    if (line === "END:VEVENT") {
      const ev = cur; cur = null;
      if (!ev?.UID || !ev.DTSTART) { skipped++; continue; }
      const s = icsInstant(ev.DTSTART.value, ev.DTSTART.params, tz);
      const e = ev.DTEND ? icsInstant(ev.DTEND.value, ev.DTEND.params, tz) : null;
      if (!s) { skipped++; continue; }
      const allDay = s.time === null;
      let endDate = s.date;
      if (allDay && e?.date && e.time === null) endDate = addDays(e.date, -1) < s.date ? s.date : addDays(e.date, -1); // DTEND exclusive
      if (!allDay && e?.date && e.time) endDate = e.date;
      const rid = ev["RECURRENCE-ID"]?.value;
      events.push({
        uid: rid ? `${ev.UID.value}#${rid}` : ev.UID.value,
        recurring: !!ev.RRULE,
        fields: {
          title: unescapeText(ev.SUMMARY?.value ?? "").trim() || "(제목 없음)",
          start_date: s.date, end_date: endDate, all_day: allDay,
          start_time: allDay ? null : s.time, end_time: allDay ? null : (e?.time ?? null),
          status: ev.STATUS?.value === "TENTATIVE" ? "tentative" : "confirmed",
          note: ev.DESCRIPTION ? unescapeText(ev.DESCRIPTION.value).slice(0, 2000) : null,
        },
      });
      continue;
    }
    if (!cur) continue;
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const [name, ...paramParts] = line.slice(0, idx).split(";");
    const params = Object.fromEntries(paramParts.map((p) => { const [k, v = ""] = p.split("="); return [k.toUpperCase(), v.replace(/^"|"$/g, "")]; }));
    cur[name.toUpperCase()] = { value: line.slice(idx + 1), params };
  }
  // the same UID twice in one feed → keep the first
  const seen = new Set<string>();
  return { events: events.filter((e) => (seen.has(e.uid) ? (skipped++, false) : (seen.add(e.uid), true))), skipped };
}
