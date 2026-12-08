// Run: node --experimental-strip-types --test src/lib/main-calendar.test.ts
// Synthetic events only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eventsOn, monthGrid, todayIn } from "./calendar.ts";
import { dedupeEvents, fromRow, isReadOnly, parseRef, sourceTag, syncLabel, toWritable, type EventRow } from "./main-calendar.ts";

const row = (over: Partial<EventRow>): EventRow => ({
  id: "e1", title: "합성 일정", start_date: "2026-12-10", end_date: "2026-12-10", all_day: true,
  start_time: null, end_time: null, status: "confirmed", note: null, source: "newtion", sync_state: "local", version: 1, ...over,
});

test("종일 여러 날 일정: 해를 넘겨도 매일 칸에 정확히 한 번", () => {
  const e = fromRow(row({ id: "ws", title: "합성 워크숍", start_date: "2026-12-30", end_date: "2027-01-01" }))!;
  assert.equal(e.endDate, "2027-01-01");
  for (const d of ["2026-12-30", "2026-12-31", "2027-01-01"]) assert.deepEqual(eventsOn([e], d).map((x) => x.id), ["ws"]);
  for (const d of ["2026-12-29", "2027-01-02"]) assert.deepEqual(eventsOn([e], d), []);
  // the January grid starts in December: the event shows in both month views
  const jan = monthGrid("2027-01").flat();
  assert.ok(jan.includes("2026-12-30") && jan.includes("2027-01-01"));
});

test("자정을 넘기는 시간 일정: 두 날짜 모두, 시작 시각은 HH:MM", () => {
  const e = fromRow(row({ id: "night", all_day: false, start_date: "2026-12-10", end_date: "2026-12-11", start_time: "23:30:00", end_time: "00:30:00", status: "tentative" }))!;
  assert.equal(e.start, "23:30");
  assert.equal(e.end, "00:30");
  assert.equal(e.status, "tentative");
  assert.equal(eventsOn([e], "2026-12-10").length, 1);
  assert.equal(eventsOn([e], "2026-12-11").length, 1);
});

test("같은 날 종일 일정이 시간 일정보다 먼저", () => {
  const a = fromRow(row({ id: "t", title: "가", all_day: false, start_time: "09:00:00", end_time: "10:00:00" }))!;
  const b = fromRow(row({ id: "d", title: "하" }))!;
  assert.deepEqual(eventsOn([a, b], "2026-12-10").map((x) => x.id), ["d", "t"]);
});

test("저장 형식 왕복: 클라이언트는 출처·동기화 필드를 쓰지 않음", () => {
  const e = fromRow(row({ all_day: false, start_time: "14:00:00", end_time: "15:30:00", note: " 메모 " }))!;
  const w = toWritable(e);
  assert.deepEqual(Object.keys(w).sort(), ["all_day", "end_date", "end_time", "location_address", "location_name", "location_url", "note", "start_date", "start_time", "status", "title"]);
  assert.ok(!("source" in w) && !("sync_state" in w));
  assert.equal(w.start_time, "14:00");
  assert.equal(w.end_date, "2026-12-10");
  const allDay = toWritable({ ...e, allDay: true });
  assert.equal(allDay.start_time, null);
  assert.equal(allDay.end_time, null);
});

test("장소: 행 ↔ 이벤트, 허용 안 된 링크는 읽을 때도 버림", () => {
  const e = fromRow(row({ location_name: "합성 카페", location_address: null, location_url: "https://maps.app.goo.gl/AbC" }))!;
  assert.deepEqual(e.place, { name: "합성 카페", url: "https://maps.app.goo.gl/AbC" });
  assert.deepEqual(fromRow(row({ location_name: null, location_url: "https://evil.example/maps" }))!.place, undefined);
  const w = toWritable({ ...e, place: { name: " 합성 카페 ", url: "https://evil.example/maps" } });
  assert.deepEqual([w.location_name, w.location_address, w.location_url], ["합성 카페", null, null]);
});

test("잘못된 행은 버림 (종료 < 시작, 시간 없는 시간 일정)", () => {
  assert.equal(fromRow(row({ start_date: "2026-12-10", end_date: "2026-12-09" }))?.endDate, undefined);
  assert.equal(fromRow(row({ all_day: false, start_time: null })), null);
});

test("시간대: Asia/Seoul의 '오늘'은 기기 시간대와 무관", () => {
  // 2026-12-08 15:30 UTC = 2026-12-09 00:30 KST = 2026-12-08 07:30 PST
  const now = new Date("2026-12-08T15:30:00Z");
  assert.equal(todayIn("Asia/Seoul", now), "2026-12-09");
  assert.equal(todayIn("America/Los_Angeles", now), "2026-12-08");
});

test("출처 태그와 동기화 상태는 별개", () => {
  const g = fromRow(row({ source: "google", sync_state: "conflict" }))!;
  assert.equal(sourceTag(g.source).label, "Google");
  assert.equal(syncLabel(g.syncState), "충돌 — 확인 필요");
  assert.equal(isReadOnly(g), false);
  const ics = fromRow(row({ source: "ics", sync_state: "readonly" }))!;
  assert.equal(sourceTag(ics.source).label, "iCloud 구독");
  assert.match(sourceTag(ics.source).title, /읽기 전용/);
  assert.equal(isReadOnly(ics), true);
  const app = fromRow(row({}))!;
  assert.equal(sourceTag(app.source).label, "Newtion");
  assert.equal(syncLabel(app.syncState), "");
  assert.equal(fromRow(row({ source: "weird", sync_state: "weird" }))!.source, "newtion");
});

test("여러 블록이 같은 캘린더를 보여도 일정은 한 번씩", () => {
  const a = fromRow(row({ id: "x" }))!, b = fromRow(row({ id: "y" }))!;
  assert.deepEqual(dedupeEvents([[a, b], [a], [b, a]]).map((e) => e.id), ["x", "y"]);
});

test("블록 참조는 uuid 두 개만 허용", () => {
  const id = "123e4567-e89b-42d3-a456-426614174000";
  assert.deepEqual(parseRef({ ref: id, owner: id }), { ref: id, owner: id });
  assert.equal(parseRef({ ref: "x", owner: id }), null);
  assert.equal(parseRef({ ref: id }), null);
  assert.equal(parseRef(null), null);
});
