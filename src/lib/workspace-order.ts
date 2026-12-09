import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Per-user workspace order. Saved server-side in user_workspace_prefs (private to each user) and
 * mirrored in localStorage. If the server table isn't there yet (migration not applied), the
 * local copy still works on this device and nothing else breaks.
 */
const KEY = (uid: string) => `newtion:wsOrder:${uid}`;

function localOrder(uid: string): string[] {
  try { return JSON.parse(localStorage.getItem(KEY(uid)) || "[]"); } catch { return []; }
}

export async function loadWorkspaceOrder(sb: SupabaseClient, uid: string): Promise<string[]> {
  const { data, error } = await sb.from("user_workspace_prefs").select("workspace_id, sort_order").order("sort_order");
  if (error || !data?.length) return localOrder(uid);
  return data.map((r: { workspace_id: string }) => r.workspace_id);
}

export async function saveWorkspaceOrder(sb: SupabaseClient, uid: string, ids: string[]): Promise<boolean> {
  try { localStorage.setItem(KEY(uid), JSON.stringify(ids)); } catch {}
  const { error } = await sb.rpc("set_workspace_order", { p_ids: ids });
  return !error;
}

/** Ordered ids first (in saved order), then the rest in their original order (e.g. newly joined). */
export function sortByOrder<T extends { id: string }>(list: T[], order: string[]): T[] {
  const rank = new Map(order.map((id, i) => [id, i]));
  return [...list].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
}

export function moveId(ids: string[], id: string, delta: number): string[] {
  const i = ids.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const next = [...ids];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
