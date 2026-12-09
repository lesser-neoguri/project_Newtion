-- Per-user workspace order (sidebar workspace switcher). Purely additive: creates one new table,
-- its RLS policy and one RPC. It never drops, replaces or updates anything that already exists, and
-- fails instead of touching anything if one of these objects is already there.
-- Split out of feature/workspace-revamp 3df1187 (20261209000000_workspace_prefs.sql, part 2).
-- Each user sees and writes only their own rows, and only for workspaces they belong to.
create table public.user_workspace_prefs (
  user_id      uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  sort_order   double precision not null,
  primary key (user_id, workspace_id)
);
alter table public.user_workspace_prefs enable row level security;
create policy "prefs: own rows" on public.user_workspace_prefs
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and public.is_member(workspace_id));
-- Signed-out clients have no use for this table (the project's default privileges would grant it).
revoke all on table public.user_workspace_prefs from anon;

-- Save my whole order at once (ids not in my memberships are ignored).
create function public.set_workspace_order(p_ids uuid[])
returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  if (select auth.uid()) is null then raise exception 'sign in first'; end if;
  insert into public.user_workspace_prefs (user_id, workspace_id, sort_order)
  select (select auth.uid()), o.id, o.ord
    from unnest(p_ids) with ordinality as o(id, ord)
   where public.is_member(o.id)
  on conflict (user_id, workspace_id) do update set sort_order = excluded.sort_order;
end;
$$;
revoke execute on function public.set_workspace_order(uuid[]) from public, anon;
grant execute on function public.set_workspace_order(uuid[]) to authenticated;
