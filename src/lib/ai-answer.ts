/**
 * Where an AI answer may go. An answer may be written into a page only when it is PROVEN that
 * everyone who can read that page can already read every source the answer used. Otherwise it stays
 * a private preview (only the asker sees it, nothing is saved).
 *
 * Reader model (checked against production policies, see supabase/tests/page_readers_model.sql):
 * a page's readers are exactly the members of its workspace — no public pages, no per-page sharing.
 * Pending invites are future readers (they join on accepting), and only workspace owners can see them.
 */
export type InsertReason = "no-page" | "read-only" | "no-sources" | "readers-differ" | "unproven";
export type InsertCheck = { ok: true } | { ok: false; reason: InsertReason };

/** Local preconditions, before asking the server. ok = "worth checking the readers". */
export function canInsertAnswer(opts: {
  currentWorkspaceId: string | null; currentPageId: string | null; canEdit: boolean; sourceWorkspaceIds: string[];
}): InsertCheck {
  if (!opts.currentPageId || !opts.currentWorkspaceId) return { ok: false, reason: "no-page" };
  if (!opts.canEdit) return { ok: false, reason: "read-only" };
  if (opts.sourceWorkspaceIds.length === 0) return { ok: false, reason: "no-sources" };
  return { ok: true };
}

/**
 * The reader check itself (server side, with what the asker's own session could read).
 * - members: user ids per workspace; null = couldn't read (→ unproven).
 * - targetInvites: pending invites of the target workspace; null = not visible to me (not owner).
 */
export function readersCovered(o: {
  me: string;
  targetWorkspaceId: string;
  sourceWorkspaceIds: string[];
  members: Record<string, string[] | null>;
  targetInvites: number | null;
}): InsertCheck {
  const sources = [...new Set(o.sourceWorkspaceIds)];
  if (!sources.length) return { ok: false, reason: "no-sources" };
  const others = sources.filter((w) => w !== o.targetWorkspaceId);
  if (!others.length) return { ok: true }; // same workspace → same readers
  const target = o.members[o.targetWorkspaceId];
  // I'm a member of every workspace involved; a list without me means it wasn't fully readable.
  if (!target || !target.includes(o.me)) return { ok: false, reason: "unproven" };
  if (o.targetInvites === null) return { ok: false, reason: "unproven" };
  if (o.targetInvites > 0) return { ok: false, reason: "readers-differ" };
  for (const w of others) {
    const src = o.members[w];
    if (!src || !src.includes(o.me)) return { ok: false, reason: "unproven" };
    const set = new Set(src);
    if (target.some((u) => !set.has(u))) return { ok: false, reason: "readers-differ" };
  }
  return { ok: true };
}

export const INSERT_REASON: Record<InsertReason, string> = {
  "no-page": "페이지를 연 상태에서만 본문에 넣을 수 있어요.",
  "read-only": "이 페이지를 편집할 권한이 없어요.",
  "no-sources": "근거 문서가 없어 본문에 넣지 않아요.",
  "readers-differ": "이 페이지를 읽는 사람 중 근거 문서를 볼 수 없는 사람이 있어(초대 대기 포함), 나에게만 보이는 미리보기로 둡니다.",
  "unproven": "이 페이지를 읽는 모든 사람이 근거 문서를 볼 수 있는지 확인하지 못해, 나에게만 보이는 미리보기로 둡니다.",
};

type Inline = { type: "text"; text: string; styles: Record<string, boolean> };
export type AnswerBlock = { type: "paragraph" | "bulletListItem"; content: Inline[] };

/** Plain answer text → BlockNote blocks: a label line, then one block per line ("- " → bullet). */
export function answerToBlocks(text: string, question: string, sourceTitles: string[]): AnswerBlock[] {
  const t = (s: string, styles: Record<string, boolean> = {}): Inline => ({ type: "text", text: s, styles });
  const out: AnswerBlock[] = [{ type: "paragraph", content: [t(`AI 답변: ${question.slice(0, 200)}`, { bold: true })] }];
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const m = /^\s*[-•*]\s+(.*)$/.exec(line);
    out.push(m ? { type: "bulletListItem", content: [t(m[1])] } : { type: "paragraph", content: [t(line)] });
  }
  if (sourceTitles.length) out.push({ type: "paragraph", content: [t(`출처: ${sourceTitles.map((s) => `『${s}』`).join(", ")}`, { italic: true })] });
  return out;
}
