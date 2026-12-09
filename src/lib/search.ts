/** Basic search helpers (no network). */

export type SearchScope = "workspace" | "all" | "page";

export type SearchHit = {
  id: string;
  workspace_id: string;
  workspace_name: string;
  parent_id: string | null;
  kind: string;
  title: string;
  icon: string | null;
  updated_at: string;
  match: "title" | "content";
  snippet: string | null;
};

/** A short excerpt around the first case-insensitive match: { before, hit, after }. */
export function makeSnippet(text: string, term: string, radius = 40): { before: string; hit: string; after: string } | null {
  const t = term.trim();
  if (!text || !t) return null;
  const i = text.toLocaleLowerCase().indexOf(t.toLocaleLowerCase());
  if (i < 0) return null;
  const start = Math.max(0, i - radius);
  const end = Math.min(text.length, i + t.length + radius);
  return {
    before: (start > 0 ? "…" : "") + text.slice(start, i),
    hit: text.slice(i, i + t.length),
    after: text.slice(i + t.length, end) + (end < text.length ? "…" : ""),
  };
}

/** The page id in a /w/<ws>/p/<page> path, if any. */
export function pageIdFromPath(path: string | null | undefined): string | null {
  const m = /^\/w\/[^/]+\/p\/([0-9a-f-]{36})(?:[/?#]|$)/i.exec(path ?? "");
  return m ? m[1] : null;
}
