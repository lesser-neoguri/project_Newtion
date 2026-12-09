/** The version a saved version should be compared with ("직전 버전"). */
export interface VersionLink {
  id: string;
  branch_id: string | null;
  parent_id: string | null;
  created_at: string;
}

/**
 * Returns the id of the version right before `c`:
 * its recorded parent; otherwise the next older version on the same line (main or the same branch);
 * otherwise, for a branch's first version, the version the branch was started from.
 * `commits` may be in any order. Returns null for the very first version.
 */
export function previousVersionId(
  c: VersionLink,
  commits: readonly VersionLink[],
  branchBase?: (branchId: string) => string | null | undefined,
): string | null {
  if (c.parent_id && c.parent_id !== c.id) return c.parent_id;
  let best: VersionLink | null = null;
  for (const x of commits) {
    if (x.id === c.id || x.branch_id !== c.branch_id) continue;
    const older = x.created_at < c.created_at || (x.created_at === c.created_at && x.id < c.id);
    if (!older) continue;
    if (!best || x.created_at > best.created_at || (x.created_at === best.created_at && x.id > best.id)) best = x;
  }
  if (best) return best.id;
  if (c.branch_id && branchBase) return branchBase(c.branch_id) ?? null;
  return null;
}
