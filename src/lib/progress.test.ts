// Run: node --experimental-strip-types --test src/lib/progress.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { actorLabel, dateLabel, describe, isOverdue, latestByRow, relTime, type ProgressEntry } from "./progress.ts";
import type { DbSchema } from "./types.ts";

const schema: DbSchema = {
  progressLog: true,
  properties: [
    { id: "status", name: "상태", type: "status", options: [{ id: "todo", name: "할 일", color: "gray" }, { id: "doing", name: "진행 중", color: "blue" }, { id: "done", name: "완료", color: "green" }] },
    { id: "assignee", name: "담당", type: "person" },
    { id: "due", name: "기한", type: "date" },
  ],
  views: [],
};
const names: Record<string, string> = { u1: "민수(합성)", u2: "Dot(합성)" };
const nameOf = (id: string) => names[id] ?? "알 수 없음";
const e = (over: Partial<ProgressEntry>): ProgressEntry => ({
  id: "x", row_id: "r1", author_id: "u1", actor_kind: "user", kind: "change", prop_id: "status",
  from_value: "todo", to_value: "doing", body: null, created_at: "2026-12-08T00:00:00Z", ...over,
});

test("변경 기록을 사람이 읽는 문장으로", () => {
  assert.equal(describe(e({}), schema, nameOf), "상태: 할 일 → 진행 중");
  assert.equal(describe(e({ prop_id: "assignee", from_value: null, to_value: "u2" }), schema, nameOf), "담당: 없음 → Dot(합성)");
  assert.equal(describe(e({ prop_id: "due", from_value: "2026-12-10", to_value: "2026-12-12" }), schema, nameOf), "기한: 12월 10일 → 12월 12일");
  assert.equal(describe(e({ kind: "created", prop_id: null }), schema, nameOf), "카드를 만들었어요");
  assert.equal(describe(e({ kind: "note", prop_id: null, body: "초안 공유" }), schema, nameOf), "초안 공유");
  assert.equal(describe(e({ prop_id: "gone", from_value: "a", to_value: "b" }), schema, nameOf), "gone: a → b", "지워진 속성도 원래 값 그대로");
});

test("작성자: MCP 경로는 표시", () => {
  assert.equal(actorLabel(e({}), nameOf), "민수(합성)");
  assert.equal(actorLabel(e({ author_id: "u2", actor_kind: "mcp" }), nameOf), "Dot(합성) (MCP 연동)");
  assert.equal(actorLabel(e({ author_id: null }), nameOf), "알 수 없음");
});

test("상대 시간", () => {
  const now = new Date("2026-12-08T12:00:00Z");
  assert.equal(relTime("2026-12-08T11:59:30Z", now), "방금");
  assert.equal(relTime("2026-12-08T11:55:00Z", now), "5분 전");
  assert.equal(relTime("2026-12-08T09:00:00Z", now), "3시간 전");
  assert.equal(relTime("2026-12-06T12:00:00Z", now), "2일 전");
});

test("카드별 최신 기록 하나", () => {
  const list = [e({ id: "3", row_id: "a" }), e({ id: "2", row_id: "b" }), e({ id: "1", row_id: "a" })];
  const m = latestByRow(list);
  assert.equal(m.get("a")!.id, "3");
  assert.equal(m.get("b")!.id, "2");
});

test("기한 지남: 오늘 이전 + 완료 아님", () => {
  assert.equal(isOverdue("2026-12-07", "진행 중", "2026-12-08"), true);
  assert.equal(isOverdue("2026-12-07", "완료", "2026-12-08"), false);
  assert.equal(isOverdue("2026-12-08", "진행 중", "2026-12-08"), false);
  assert.equal(isOverdue(null, "진행 중", "2026-12-08"), false);
  assert.equal(dateLabel("2026-01-05"), "1월 5일");
});
