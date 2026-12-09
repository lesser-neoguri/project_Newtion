import { readersCovered, type InsertCheck } from "@/lib/ai-answer";
import { supabaseServer } from "@/lib/supabase/server";

export const runtime = "nodejs";

/**
 * May this AI answer be written into this page? Proven with the asker's own session (RLS) only:
 * - the target page and every source page must be readable by me, and I must be able to edit the target;
 * - sources in the target's workspace: same readers (workspace members) → allowed;
 * - sources elsewhere: every member of the target workspace must be a member of each source workspace,
 *   and the target must have no pending invite — which only an owner can see. Anything I can't read
 *   makes the answer a private preview ("unproven"). Writes nothing.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ids = (v: unknown, max: number) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && UUID.test(x)))].slice(0, max) : []);
const no = (reason: Extract<InsertCheck, { ok: false }>["reason"], status = 200) => Response.json({ ok: false, reason }, { status });

export async function POST(req: Request) {
  let body: { pageId?: unknown; sourceWorkspaceIds?: unknown; sourcePageIds?: unknown };
  try { body = await req.json(); } catch { return no("unproven", 400); }
  const pageId = typeof body.pageId === "string" && UUID.test(body.pageId) ? body.pageId : null;
  if (!pageId) return no("no-page", 400);
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  const me = auth.user?.id;
  if (!me) return no("unproven", 401);

  const { data: page } = await sb.from("pages").select("workspace_id").eq("id", pageId).maybeSingle();
  if (!page) return no("unproven");
  const target = page.workspace_id as string;
  const { data: mine } = await sb.from("workspace_members").select("role").eq("workspace_id", target).eq("user_id", me).maybeSingle();
  if (!mine) return no("unproven");
  if (mine.role !== "owner" && mine.role !== "editor") return no("read-only");

  const sourceWs = new Set(ids(body.sourceWorkspaceIds, 20));
  const pageIds = ids(body.sourcePageIds, 50);
  if (pageIds.length) {
    const { data: src, error } = await sb.from("pages").select("id, workspace_id").in("id", pageIds);
    if (error || (src ?? []).length !== pageIds.length) return no("unproven"); // a source I can't read (or gone)
    for (const s of src!) sourceWs.add(s.workspace_id as string);
  }
  if (!sourceWs.size) return no("no-sources");

  const others = [...sourceWs].filter((w) => w !== target);
  const members: Record<string, string[] | null> = {};
  let targetInvites: number | null = null;
  if (others.length) {
    const all = [target, ...others];
    const { data: rows, error } = await sb.from("workspace_members").select("workspace_id, user_id").in("workspace_id", all);
    if (error) return no("unproven");
    for (const w of all) members[w] = null;
    for (const r of rows ?? []) (members[r.workspace_id as string] ??= []).push(r.user_id as string);
    if (mine.role === "owner") {
      const { count, error: e2 } = await sb.from("workspace_invites").select("id", { count: "exact", head: true }).eq("workspace_id", target);
      if (!e2 && typeof count === "number") targetInvites = count;
    }
  }
  const check = readersCovered({ me, targetWorkspaceId: target, sourceWorkspaceIds: [...sourceWs], members, targetInvites });
  return Response.json(check);
}
