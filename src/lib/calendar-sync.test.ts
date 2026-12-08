// Run: node --experimental-strip-types --test src/lib/calendar-sync.test.ts
// Synthetic fixtures only — no network, no accounts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fromGoogle, parseIcs, planGoogleSync, pushOutcome, toGoogle, wallClock, type GoogleEvent, type SyncRow } from "./calendar-sync.ts";

const TZ = "Asia/Seoul";
const row = (over: Partial<SyncRow>): SyncRow => ({
  id: "r1", title: "합성", start_date: "2026-12-10", end_date: "2026-12-10", all_day: true, start_time: null, end_time: null,
  status: "confirmed", note: null, source: "newtion", sync_state: "local", external_id: null, external_etag: null, ...over,
});
const g = (over: Partial<GoogleEvent>): GoogleEvent => ({
  id: "g1", etag: '"e1"', status: "confirmed", summary: "합성 구글", start: { date: "2026-12-10" }, end: { date: "2026-12-11" }, ...over,
});
const kinds = (p: { actions: { kind: string }[] }) => p.actions.map((a) => a.kind);

test("Google 종일: end.date는 배타적 → 마지막 날 포함으로", () => {
  const f = fromGoogle(g({ start: { date: "2026-12-30" }, end: { date: "2027-01-02" } }), TZ)!;
  assert.equal(f.start_date, "2026-12-30");
  assert.equal(f.end_date, "2027-01-01");
  assert.equal(f.all_day, true);
  // and back
  const body = toGoogle(row({ start_date: "2026-12-30", end_date: "2027-01-01" }), TZ);
  assert.deepEqual([body.start?.date, body.end?.date], ["2026-12-30", "2027-01-02"]);
});

test("Google 시간 일정: 다른 시간대로 만든 일정도 서울 벽시계로, 날짜 넘김 반영", () => {
  // 2026-12-10 10:30 New York (EST, UTC-5) = 2026-12-11 00:30 Seoul
  const f = fromGoogle(g({ start: { dateTime: "2026-12-10T10:30:00-05:00" }, end: { dateTime: "2026-12-10T11:30:00-05:00" } }), TZ)!;
  assert.deepEqual([f.start_date, f.start_time, f.end_date, f.end_time], ["2026-12-11", "00:30", "2026-12-11", "01:30"]);
  const back = toGoogle(row({ all_day: false, start_time: "23:30", end_time: "00:30", end_date: "2026-12-11" }), TZ);
  assert.deepEqual(back.start, { dateTime: "2026-12-10T23:30:00", timeZone: TZ });
  assert.deepEqual(back.end, { dateTime: "2026-12-11T00:30:00", timeZone: TZ });
  assert.equal(back.extendedProperties?.private?.newtionId, "r1");
});

test("wallClock", () => assert.deepEqual(wallClock("2026-12-08T15:30:00Z", TZ), { date: "2026-12-09", time: "00:30" }));

test("가져오기: 새 일정 insert, 같은 일정이 두 번 와도 한 번", () => {
  const p = planGoogleSync([], [g({}), g({})], TZ, false);
  assert.deepEqual(kinds(p), ["insertLocal"]);
});

test("이미 연결된 일정: etag 같으면 아무것도 안 함, 바뀌면 앱 쪽 갱신", () => {
  const linked = row({ source: "google", sync_state: "synced", external_id: "g1", external_etag: '"e1"' });
  assert.deepEqual(kinds(planGoogleSync([linked], [g({})], TZ, false)), []);
  const p = planGoogleSync([linked], [g({ etag: '"e2"', summary: "바뀜" })], TZ, false);
  assert.deepEqual(kinds(p), ["updateLocal"]);
});

test("충돌: 앱에서 수정(pending) + Google에서도 수정 → 덮어쓰지 않고 conflict", () => {
  const pending = row({ source: "google", sync_state: "pending", external_id: "g1", external_etag: '"e1"', title: "앱 수정" });
  assert.deepEqual(kinds(planGoogleSync([pending], [g({ etag: '"e2"' })], TZ, false)), ["conflict"]);
  // remote unchanged → push with If-Match
  const p = planGoogleSync([pending], [g({})], TZ, false);
  assert.equal(p.actions[0].kind, "pushUpdate");
  assert.equal((p.actions[0] as { ifMatch: string }).ifMatch, '"e1"');
  assert.equal(pushOutcome(412).sync_state, "conflict");
  assert.deepEqual(pushOutcome(200, { id: "g1", etag: '"e3"' }), { sync_state: "synced", external_id: "g1", external_etag: '"e3"' });
});

test("Google에서 삭제(cancelled): 앱 쪽 삭제, 단 앱에서 수정 중이면 conflict", () => {
  const synced = row({ source: "google", sync_state: "synced", external_id: "g1", external_etag: '"e1"' });
  assert.deepEqual(kinds(planGoogleSync([synced], [g({ status: "cancelled" })], TZ, false)), ["deleteLocal"]);
  assert.deepEqual(kinds(planGoogleSync([{ ...synced, sync_state: "pending" }], [g({ status: "cancelled" })], TZ, false)), ["conflict"]);
  // full listing without it → deleted remotely
  assert.deepEqual(kinds(planGoogleSync([synced], [], TZ, true)), ["deleteLocal"]);
  // incremental page without it → nothing
  assert.deepEqual(kinds(planGoogleSync([synced], [], TZ, false)), []);
});

test("내보내기: 확정 앱 일정만, 후보·ICS는 보내지 않음", () => {
  const p = planGoogleSync([
    row({ id: "a" }),
    row({ id: "b", status: "tentative" }),
    row({ id: "c", source: "ics", sync_state: "readonly", external_id: "ics-1" }),
  ], [], TZ, false);
  assert.deepEqual(p.actions.map((a) => `${a.kind}:${(a as { id: string }).id}`), ["pushInsert:a"]);
  assert.deepEqual(p.skipped.map((s) => s.id), ["b"]);
});

test("보낸 뒤 Google id 저장 전 중단돼도 재실행 시 중복 생성 없이 연결", () => {
  const unsaved = row({ id: "a" });
  const p = planGoogleSync([unsaved], [g({ id: "g9", extendedProperties: { private: { newtionId: "a" } } })], TZ, false);
  assert.deepEqual(kinds(p), ["linkLocal"]);
});

test("동기화 계획은 출처를 바꾸지 않음 (Google 일정을 앱에서 고쳐 보내도 Google로 남음)", () => {
  const pending = row({ source: "google", sync_state: "pending", external_id: "g1", external_etag: '"e1"' });
  const synced = row({ id: "r2", source: "google", sync_state: "synced", external_id: "g2", external_etag: '"x"' });
  const p = planGoogleSync([pending, synced], [g({}), g({ id: "g2", etag: '"y"' }), g({ id: "g3" })], TZ, false);
  assert.deepEqual(kinds(p), ["pushUpdate", "updateLocal", "insertLocal"]);
  // no action carries a source/sync_state field: the writer keeps source and only sets sync_state from pushOutcome
  assert.ok(!JSON.stringify(p.actions).match(/"source"|"sync_state"/));
});

const ICS = [
  "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//synthetic//test//KO",
  "BEGIN:VEVENT", "UID:allday-1@example.test", "SUMMARY:합성 휴가\\, 3일", "DTSTART;VALUE=DATE:20261230", "DTEND;VALUE=DATE:20270102", "END:VEVENT",
  "BEGIN:VEVENT", "UID:utc-1@example.test", "SUMMARY:합성 UTC 회의", "DTSTART:20261208T153000Z", "DTEND:20261208T163000Z", "STATUS:TENTATIVE", "END:VEVENT",
  "BEGIN:VEVENT", "UID:ny-1@example.test", "SUMMARY:합성 뉴욕", "DTSTART;TZID=America/New_York:20261210T103000", "DTEND;TZID=America/New_York:20261210T113000", "END:VEVENT",
  "BEGIN:VEVENT", "UID:rec-1@example.test", "SUMMARY:합성 반복", "DTSTART;VALUE=DATE:20261201", "RRULE:FREQ=WEEKLY", "DESCRIPTION:줄1\\n줄2", "END:VEVENT",
  "BEGIN:VEVENT", "UID:allday-1@example.test", "SUMMARY:중복", "DTSTART;VALUE=DATE:20261230", "END:VEVENT",
  "BEGIN:VEVENT", "SUMMARY:UID 없음", "DTSTART;VALUE=DATE:20261230", "END:VEVENT",
  "BEGIN:VEVENT", "UID:fold-1@example.test", "SUMMARY:합성 긴 제", " 목 이어짐", "DTSTART;VALUE=DATE:20261215", "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

test("ICS(읽기 전용): 종일 배타 종료, UTC·TZID → 서울, 후보, 반복 표시, 중복 UID·UID 없음 제외, 줄 접기", () => {
  const { events, skipped } = parseIcs(ICS, TZ);
  const by = Object.fromEntries(events.map((e) => [e.uid, e]));
  assert.equal(skipped, 2);
  assert.equal(events.length, 5);
  assert.deepEqual([by["allday-1@example.test"].fields.title, by["allday-1@example.test"].fields.end_date], ["합성 휴가, 3일", "2027-01-01"]);
  const utc = by["utc-1@example.test"].fields;
  assert.deepEqual([utc.start_date, utc.start_time, utc.end_time, utc.status], ["2026-12-09", "00:30", "01:30", "tentative"]);
  const ny = by["ny-1@example.test"].fields;
  assert.deepEqual([ny.start_date, ny.start_time, ny.end_time], ["2026-12-11", "00:30", "01:30"]);
  assert.equal(by["rec-1@example.test"].recurring, true);
  assert.equal(by["rec-1@example.test"].fields.note, "줄1\n줄2");
  assert.equal(by["fold-1@example.test"].fields.title, "합성 긴 제목 이어짐");
});
