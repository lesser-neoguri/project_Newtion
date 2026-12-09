"use client";

import { useEffect, useState } from "react";
import { canInsertAnswer, type InsertCheck } from "./ai-answer";

export type ScopeState = InsertCheck | { ok: null };

/**
 * Local preconditions first, then the server proves who can read the page vs. the sources.
 * While checking (or if the check fails) the answer is NOT insertable.
 */
export function useAnswerScope(o: {
  workspaceId: string | null; pageId: string | null; canEdit: boolean; sourceWorkspaceIds: string[]; sourcePageIds?: string[]; enabled: boolean;
}): ScopeState {
  const local = canInsertAnswer({ currentWorkspaceId: o.workspaceId, currentPageId: o.pageId, canEdit: o.canEdit, sourceWorkspaceIds: [...o.sourceWorkspaceIds, ...(o.sourcePageIds ?? [])] });
  const key = JSON.stringify([o.pageId, o.sourceWorkspaceIds, o.sourcePageIds ?? []]);
  const [state, setState] = useState<{ key: string; check: InsertCheck } | null>(null);
  const need = o.enabled && local.ok;
  useEffect(() => {
    if (!need) return;
    let alive = true;
    const [pageId, sourceWorkspaceIds, sourcePageIds] = JSON.parse(key);
    fetch("/api/answer-scope", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageId, sourceWorkspaceIds, sourcePageIds }) })
      .then((r) => r.json())
      .then((j: InsertCheck) => { if (alive) setState({ key, check: j && (j.ok === true || j.ok === false) ? j : { ok: false, reason: "unproven" } }); })
      .catch(() => { if (alive) setState({ key, check: { ok: false, reason: "unproven" } }); });
    return () => { alive = false; };
  }, [need, key]);
  if (!local.ok) return local;
  if (!o.enabled) return { ok: null };
  return state?.key === key ? state.check : { ok: null };
}
