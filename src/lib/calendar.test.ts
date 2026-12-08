// Run: node --test src/lib/calendar.test.ts   (Node 22+, type stripping; no extra dependencies)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addMonths, eventsOn, isDate, monthGrid, normalizeCalendar, timeLabel, todayIn, validateEvent, weekday,
  type CalEvent,
} from "./calendar.ts";

test("today follows Asia/Seoul, not the device zone", () => {
  // 2026-12-08 16:30 UTC is already 2026-12-09 01:30 in Seoul.
  const t = new Date("2026-12-08T16:30:00Z");
  assert.equal(todayIn("Asia/Seoul", t), "2026-12-09");
  assert.equal(todayIn("UTC", t), "2026-12-08");
  assert.equal(todayIn("Not/AZone", t), "2026-12-09", "unknown zone falls back to Asia/Seoul");
});

test("month grid: Sunday-first full weeks", () => {
  const g = monthGrid("2026-12");
  assert.equal(g[0][0], "2026-11-29"); // Dec 1 2026 is a Tuesday
  assert.equal(g.at(-1)!.at(-1), "2027-01-02");
  assert.ok(g.every((w) => w.length === 7));
  assert.equal(monthGrid("2026-02").length, 4); // Feb 2026 starts on Sunday, 28 days
  assert.equal(monthGrid("2026-08").length, 6);
  assert.equal(weekday("2026-12-25"), 5);
  assert.equal(addMonths("2026-12", 1), "2027-01");
  assert.equal(addMonths("2026-01", -1), "2025-12");
});

test("dates are real dates", () => {
  assert.ok(isDate("2028-02-29"));
  assert.ok(!isDate("2026-02-29"));
  assert.ok(!isDate("2026-13-01"));
  assert.ok(!isDate("26-1-1"));
});

const ev = (p: Partial<CalEvent>): CalEvent => ({ id: "x", title: "회의", date: "2026-12-10", allDay: true, status: "confirmed", ...p });

test("validation: date-only and timed events", () => {
  assert.equal(validateEvent(ev({})), null);
  assert.equal(validateEvent(ev({ allDay: false, start: "14:00", end: "15:30" })), null);
  assert.match(validateEvent(ev({ title: " " }))!, /제목/);
  assert.match(validateEvent(ev({ allDay: false }))!, /시작 시간/);
  assert.match(validateEvent(ev({ allDay: false, start: "15:00", end: "14:00" }))!, /종료 시간/);
  assert.equal(validateEvent(ev({ allDay: false, start: "22:00", end: "02:00", endDate: "2026-12-11" })), null, "overnight is fine");
  assert.match(validateEvent(ev({ endDate: "2026-12-09" }))!, /종료일/);
});

test("events on a day: multi-day spans, all-day first, then by time", () => {
  const list = [
    ev({ id: "a", title: "오후 회의", allDay: false, start: "14:00" }),
    ev({ id: "b", title: "워크숍", date: "2026-12-09", endDate: "2026-12-11" }),
    ev({ id: "c", title: "아침 점검", allDay: false, start: "09:00" }),
    ev({ id: "d", title: "다른 날", date: "2026-12-12" }),
  ];
  assert.deepEqual(eventsOn(list, "2026-12-10").map((e) => e.id), ["b", "c", "a"]);
  assert.deepEqual(eventsOn(list, "2026-12-11").map((e) => e.id), ["b"]);
});

test("normalize: drops broken events, fixes kinds and status", () => {
  const d = normalizeCalendar({
    tz: "Nowhere/Zone",
    month: "2026-12",
    events: [
      { title: "후보 일정", date: "2026-12-03", status: "tentative" } as CalEvent,
      { title: "시간 일정", date: "2026-12-04", start: "10:00", end: "11:00" } as CalEvent, // no allDay flag → timed
      { title: "종일로 표시", date: "2026-12-05", allDay: true, start: "10:00" } as CalEvent, // times dropped
      { title: "", date: "2026-12-06" } as CalEvent,
      { title: "잘못된 날짜", date: "2026-02-30" } as CalEvent,
      null as unknown as CalEvent,
    ],
  });
  assert.equal(d.tz, "Asia/Seoul");
  assert.equal(d.month, "2026-12");
  assert.equal(d.events.length, 3);
  assert.equal(d.events[0].status, "tentative");
  assert.equal(d.events[0].allDay, true);
  assert.equal(d.events[1].allDay, false);
  assert.equal(d.events[1].start, "10:00");
  assert.equal(d.events[2].allDay, true);
  assert.equal(d.events[2].start, undefined);
  assert.ok(d.events.every((e) => e.id));
});

test("time label", () => {
  assert.equal(timeLabel("00:05"), "오전 12:05");
  assert.equal(timeLabel("12:00"), "오후 12:00");
  assert.equal(timeLabel("14:30"), "오후 2:30");
});
