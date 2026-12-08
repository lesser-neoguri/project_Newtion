/**
 * Calendar block logic (pure, no React) — month grid, "today" in a time zone, event validation.
 *
 * Events keep wall-clock values in the calendar's time zone (default Asia/Seoul): a date
 * "YYYY-MM-DD" and, for timed events, "HH:MM" start/end. Nothing is converted to UTC, so an
 * event at 14:00 stays 14:00 for everyone reading the page, whatever their device's zone.
 */

import { sanitizePlace, type Place } from "./map-links.ts";

export type { Place };
export const DEFAULT_TZ = "Asia/Seoul";

export type EventStatus = "confirmed" | "tentative";

export interface CalEvent {
  id: string;
  title: string;
  /** First day, YYYY-MM-DD. */
  date: string;
  /** Last day for multi-day events (inclusive). Omitted or equal to date = one day. */
  endDate?: string;
  /** true = date only (no times). */
  allDay: boolean;
  /** HH:MM, timed events only. */
  start?: string;
  end?: string;
  /** confirmed = 확정, tentative = 후보 */
  status: EventStatus;
  note?: string;
  /** 장소: name / address / allowlisted Google·Apple map link. Opened only as an external link. */
  place?: Place;
}

export interface CalendarData {
  tz: string;
  /** Month shown when the page opens, YYYY-MM. Empty = this month. */
  month?: string;
  events: CalEvent[];
}

export const CALENDAR_DEFAULT: CalendarData = { tz: DEFAULT_TZ, events: [] };

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const pad = (n: number) => String(n).padStart(2, "0");
export const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** A real calendar date (rejects 2026-02-30). */
export function isDate(s: unknown): s is string {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  return d <= daysInMonth(y, m);
}
export const isTime = (s: unknown): s is string => typeof s === "string" && TIME_RE.test(s);

export function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Today's date in a time zone, e.g. todayIn("Asia/Seoul") at 2026-12-08T16:30Z → "2026-12-09". */
export function todayIn(tz: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: safeTz(tz), year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function safeTz(tz: string | undefined): string {
  if (!tz) return DEFAULT_TZ;
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return tz; } catch { return DEFAULT_TZ; }
}

/** 0 = Sunday. Uses UTC math on a date-only value, so the device's zone can't shift it. */
export function weekday(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDays(date: string, n: number) {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export function addMonths(month: string, n: number) {
  const [y, m] = month.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}`;
}

/** Weeks (Sunday first) covering a month, as YYYY-MM-DD strings; 5 or 6 rows. */
export function monthGrid(month: string): string[][] {
  const [y, m] = month.split("-").map(Number);
  const first = ymd(y, m, 1);
  const last = ymd(y, m, daysInMonth(y, m));
  let day = addDays(first, -weekday(first));
  const weeks: string[][] = [];
  while (day <= last) {
    const week: string[] = [];
    for (let i = 0; i < 7; i++) { week.push(day); day = addDays(day, 1); }
    weeks.push(week);
  }
  return weeks;
}

export const lastDay = (e: CalEvent) => (e.endDate && e.endDate > e.date ? e.endDate : e.date);

/** Events touching a day, all-day first, then by start time, then title. */
export function eventsOn(events: CalEvent[], date: string): CalEvent[] {
  return events
    .filter((e) => e.date <= date && date <= lastDay(e))
    .sort((a, b) =>
      Number(b.allDay) - Number(a.allDay) ||
      (a.start ?? "").localeCompare(b.start ?? "") ||
      a.title.localeCompare(b.title, "ko"));
}

/** Problem with an event as entered, or null when it can be saved. */
export function validateEvent(e: Partial<CalEvent>): string | null {
  if (!e.title?.trim()) return "제목을 입력하세요.";
  if (!isDate(e.date)) return "날짜가 올바르지 않아요.";
  if (e.endDate && (!isDate(e.endDate) || e.endDate < e.date)) return "종료일이 시작일보다 빨라요.";
  if (!e.allDay) {
    if (!isTime(e.start)) return "시작 시간을 입력하세요.";
    if (e.end && !isTime(e.end)) return "종료 시간이 올바르지 않아요.";
    const sameDay = !e.endDate || e.endDate === e.date;
    if (e.end && sameDay && e.end < e.start!) return "종료 시간이 시작 시간보다 빨라요.";
  }
  return null;
}

/**
 * Clean stored data: drop malformed events (AI tools and old copies can write anything),
 * fill defaults, and strip fields that don't apply (times on all-day events).
 */
export function normalizeCalendar(raw: Partial<CalendarData> | undefined): CalendarData {
  const events: CalEvent[] = [];
  const list = Array.isArray(raw?.events) ? raw!.events : [];
  list.forEach((x, i) => {
    if (!x || typeof x !== "object") return;
    // Timed only when a valid start time exists and it isn't explicitly marked all-day.
    const allDay = !(x.allDay !== true && isTime(x.start));
    const e: CalEvent = {
      id: typeof x.id === "string" && x.id ? x.id : `e${i}`,
      title: typeof x.title === "string" ? x.title : "",
      date: x.date as string,
      allDay,
      status: x.status === "tentative" ? "tentative" : "confirmed",
    };
    if (isDate(x.endDate) && x.endDate > e.date) e.endDate = x.endDate;
    if (!allDay) { e.start = x.start; if (isTime(x.end)) e.end = x.end; }
    if (typeof x.note === "string" && x.note) e.note = x.note;
    const place = sanitizePlace(x.place); // drops links that aren't allowlisted map links
    if (place) e.place = place;
    if (validateEvent(e) === null) events.push(e);
  });
  const month = typeof raw?.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw.month) ? raw.month : undefined;
  return { tz: safeTz(raw?.tz), ...(month ? { month } : {}), events };
}

/** "오후 2:00", for display. */
export function timeLabel(t: string) {
  const [h, m] = t.split(":").map(Number);
  return `${h < 12 ? "오전" : "오후"} ${h % 12 || 12}:${pad(m)}`;
}
