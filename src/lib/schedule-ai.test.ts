import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeProposals, sameEvent, scheduleSystemPrompt, stubProposals } from "./schedule-ai.ts";

test("prompt carries today, weekday and zone", () => {
  const s = scheduleSystemPrompt("2026-12-09", "Asia/Seoul");
  assert.match(s, /2026-12-09 \(수요일\)/);
  assert.match(s, /Asia\/Seoul/);
});
test("normalize keeps valid proposals, drops bad dates/times and duplicates, caps at 5", () => {
  const out = normalizeProposals([
    { title: " 합성 회의 ", date: "2026-12-15", allDay: false, start: "15:00", end: "16:30", tentative: false },
    { title: "합성 회의", date: "2026-12-15", allDay: false, start: "15:00", end: "16:30" }, // duplicate
    { title: "끝이 빠름", date: "2026-12-15", allDay: false, start: "15:00", end: "14:00" },
    { title: "없는 날", date: "2026-02-30", allDay: true },
    { title: "", date: "2026-12-16", allDay: true },
    { title: "워크숍", date: "2026-12-20", endDate: "2026-12-21", allDay: true, start: "09:00", tentative: true },
    ...Array.from({ length: 6 }, (_, i) => ({ title: `x${i}`, date: "2026-12-22", allDay: true })),
  ]);
  assert.equal(out.length, 5);
  assert.deepEqual(out[0], { title: "합성 회의", date: "2026-12-15", allDay: false, status: "confirmed", start: "15:00", end: "16:30" });
  assert.deepEqual(out[1], { title: "워크숍", date: "2026-12-20", allDay: true, status: "tentative", endDate: "2026-12-21" });
  assert.deepEqual(normalizeProposals(undefined), []);
});
test("sameEvent ignores spacing/case, not times or days", () => {
  const a = { title: "합성  회의", date: "2026-12-15", allDay: false, start: "15:00", end: "16:00", status: "confirmed" as const };
  assert.ok(sameEvent(a, { ...a, title: "합성 회의" }));
  assert.ok(!sameEvent(a, { ...a, start: "15:30" }));
  assert.ok(!sameEvent(a, { ...a, date: "2026-12-16" }));
  assert.ok(sameEvent({ ...a, allDay: true, start: undefined }, { ...a, allDay: true, start: "09:00" }));
});
test("stub parser", () => {
  const p = normalizeProposals(stubProposals("2026-12-15 15:00-16:30 합성 회의; 내일 합성 점심 후보\n2026-12-20~2026-12-21 합성 워크숍", "2026-12-09"));
  assert.deepEqual(p.map((x) => [x.title, x.date, x.endDate ?? "", x.start ?? "", x.end ?? "", x.status]), [
    ["합성 회의", "2026-12-15", "", "15:00", "16:30", "confirmed"],
    ["합성 점심", "2026-12-10", "", "", "", "tentative"],
    ["합성 워크숍", "2026-12-20", "2026-12-21", "", "", "confirmed"],
  ]);
});
