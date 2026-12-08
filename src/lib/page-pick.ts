/**
 * Candidates for "기존 페이지 넣기" (/ menu → put an existing page here as a page block).
 *
 * Only pages the reader can already see are offered: the workspace's own page list, which is loaded
 * under RLS for the signed-in user. Nothing is copied: the block stores just {pageId}; each reader's
 * title comes from their own page list at display time, so a page someone can't open shows as
 * "볼 수 없는 페이지" for them and its title is never written into the shared document.
 */

export interface PickablePage { id: string; title: string | null; kind?: string; parent_id?: string | null }

export interface Candidate<P extends PickablePage> { page: P; /** already placed in this document */ linked: boolean }

const norm = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, "");

/** Title match ignoring case and spaces ("회의메모" finds "회의 메모", "meeting" finds "Meeting Notes"). */
export function titleMatches(title: string | null, query: string): boolean {
  const q = norm(query);
  return !q || norm(title || "제목 없음").includes(q);
}

export function pageCandidates<P extends PickablePage>(
  pages: P[], query: string, opts: { selfId?: string | null; linked?: Set<string>; limit?: number } = {},
): Candidate<P>[] {
  const linked = opts.linked ?? new Set<string>();
  const list = pages
    .filter((p) => p.id !== opts.selfId && p.kind !== "row" && titleMatches(p.title, query))
    .map((page) => ({ page, linked: linked.has(page.id) }));
  // pages not yet in this document first, then by how well the title starts with the query
  const q = norm(query);
  list.sort((a, b) => Number(a.linked) - Number(b.linked)
    || Number(!norm(a.page.title || "").startsWith(q)) - Number(!norm(b.page.title || "").startsWith(q)));
  return list.slice(0, opts.limit ?? 8);
}

/** Page ids already placed in a document by page blocks (nested blocks included). */
export function linkedPageIds(blocks: { type: string; props?: { data?: string }; children?: unknown[] }[]): Set<string> {
  const out = new Set<string>();
  const walk = (bs: typeof blocks) => bs.forEach((b) => {
    if (b.type === "pageLink") { try { const id = JSON.parse(b.props?.data || "{}").pageId; if (typeof id === "string" && id) out.add(id); } catch { /* malformed */ } }
    if (Array.isArray(b.children) && b.children.length) walk(b.children as typeof blocks);
  });
  walk(blocks);
  return out;
}
