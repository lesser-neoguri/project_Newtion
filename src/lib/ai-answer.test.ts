import { test } from "node:test";
import assert from "node:assert/strict";
import { answerToBlocks, canInsertAnswer, readersCovered } from "./ai-answer.ts";

const base = { currentWorkspaceId: "w1", currentPageId: "p1", canEdit: true };
test("local preconditions only: page open, can edit, has sources", () => {
  assert.deepEqual(canInsertAnswer({ ...base, sourceWorkspaceIds: ["w1", "w2"] }), { ok: true });
  assert.deepEqual(canInsertAnswer({ ...base, canEdit: false, sourceWorkspaceIds: ["w1"] }), { ok: false, reason: "read-only" });
  assert.deepEqual(canInsertAnswer({ ...base, currentPageId: null, sourceWorkspaceIds: ["w1"] }), { ok: false, reason: "no-page" });
  assert.deepEqual(canInsertAnswer({ ...base, sourceWorkspaceIds: [] }), { ok: false, reason: "no-sources" });
});
const rc = (o: Partial<Parameters<typeof readersCovered>[0]>) => readersCovered({
  me: "me", targetWorkspaceId: "T", sourceWorkspaceIds: ["S"],
  members: { T: ["me", "a"], S: ["me", "a", "b"] }, targetInvites: 0, ...o,
});
test("readers: same workspace is covered without lists", () => {
  assert.deepEqual(rc({ sourceWorkspaceIds: ["T", "T"], members: {}, targetInvites: null }), { ok: true });
  assert.deepEqual(rc({ sourceWorkspaceIds: [] }), { ok: false, reason: "no-sources" });
});
test("readers: other workspace only when every target reader is a source member and no invite is pending", () => {
  assert.deepEqual(rc({}), { ok: true });
  assert.deepEqual(rc({ members: { T: ["me", "a", "c"], S: ["me", "a", "b"] } }), { ok: false, reason: "readers-differ" });
  assert.deepEqual(rc({ targetInvites: 1 }), { ok: false, reason: "readers-differ" });
  assert.deepEqual(rc({ sourceWorkspaceIds: ["T", "S", "U"], members: { T: ["me"], S: ["me"], U: null } }), { ok: false, reason: "unproven" });
});
test("readers: anything not visible to me is unproven, never assumed", () => {
  assert.deepEqual(rc({ targetInvites: null }), { ok: false, reason: "unproven" }, "not owner → invites unknown");
  assert.deepEqual(rc({ members: { T: null, S: ["me"] } }), { ok: false, reason: "unproven" });
  assert.deepEqual(rc({ members: { T: ["a"], S: ["me", "a"] } }), { ok: false, reason: "unproven" }, "list without me = partial");
  assert.deepEqual(rc({ members: { T: ["me"], S: ["a"] } }), { ok: false, reason: "unproven" });
});
test("answer text becomes label + paragraphs/bullets + sources", () => {
  const b = answerToBlocks("첫 줄\n\n- 하나\n* 둘\n끝", "무엇?", ["A", "B"]);
  assert.deepEqual(b.map((x) => x.type), ["paragraph", "paragraph", "bulletListItem", "bulletListItem", "paragraph", "paragraph"]);
  assert.equal(b[0].content[0].text, "AI 답변: 무엇?");
  assert.equal(b[2].content[0].text, "하나");
  assert.equal(b.at(-1)!.content[0].text, "출처: 『A』, 『B』");
});
