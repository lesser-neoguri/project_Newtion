/**
 * Where an AI answer may go. Page access in Newtion is workspace membership, so an answer may be
 * written into a page only when every source page is in that page's workspace: then everyone who
 * can read the page could already read the sources. Otherwise it stays a private preview (only the
 * asker sees it, nothing is saved).
 */
export type InsertCheck = { ok: true } | { ok: false; reason: "no-page" | "read-only" | "other-workspace" | "no-sources" };

export function canInsertAnswer(opts: {
  currentWorkspaceId: string | null; currentPageId: string | null; canEdit: boolean; sourceWorkspaceIds: string[];
}): InsertCheck {
  if (!opts.currentPageId || !opts.currentWorkspaceId) return { ok: false, reason: "no-page" };
  if (!opts.canEdit) return { ok: false, reason: "read-only" };
  if (opts.sourceWorkspaceIds.length === 0) return { ok: false, reason: "no-sources" };
  if (opts.sourceWorkspaceIds.some((w) => w !== opts.currentWorkspaceId)) return { ok: false, reason: "other-workspace" };
  return { ok: true };
}

export const INSERT_REASON: Record<Exclude<InsertCheck, { ok: true }>["reason"], string> = {
  "no-page": "페이지를 연 상태에서만 본문에 넣을 수 있어요.",
  "read-only": "이 페이지를 편집할 권한이 없어요.",
  "other-workspace": "다른 워크스페이스 문서를 바탕으로 한 답이라, 이 페이지를 보는 다른 사람에게 노출되지 않도록 나에게만 보이는 미리보기로 둡니다.",
  "no-sources": "근거 문서가 없어 본문에 넣지 않아요.",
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
