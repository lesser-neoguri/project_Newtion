import { test } from "node:test";
import assert from "node:assert/strict";
import { answerToBlocks, canInsertAnswer } from "./ai-answer.ts";

const base = { currentWorkspaceId: "w1", currentPageId: "p1", canEdit: true };
test("insert only when every source is in the current page's workspace", () => {
  assert.deepEqual(canInsertAnswer({ ...base, sourceWorkspaceIds: ["w1", "w1"] }), { ok: true });
  assert.deepEqual(canInsertAnswer({ ...base, sourceWorkspaceIds: ["w1", "w2"] }), { ok: false, reason: "other-workspace" });
  assert.deepEqual(canInsertAnswer({ ...base, canEdit: false, sourceWorkspaceIds: ["w1"] }), { ok: false, reason: "read-only" });
  assert.deepEqual(canInsertAnswer({ ...base, currentPageId: null, sourceWorkspaceIds: ["w1"] }), { ok: false, reason: "no-page" });
  assert.deepEqual(canInsertAnswer({ ...base, sourceWorkspaceIds: [] }), { ok: false, reason: "no-sources" });
});
test("answer text becomes label + paragraphs/bullets + sources", () => {
  const b = answerToBlocks("첫 줄\n\n- 하나\n* 둘\n끝", "무엇?", ["A", "B"]);
  assert.deepEqual(b.map((x) => x.type), ["paragraph", "paragraph", "bulletListItem", "bulletListItem", "paragraph", "paragraph"]);
  assert.equal(b[0].content[0].text, "AI 답변: 무엇?");
  assert.equal(b[2].content[0].text, "하나");
  assert.equal(b.at(-1)!.content[0].text, "출처: 『A』, 『B』");
});
