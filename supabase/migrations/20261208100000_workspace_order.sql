-- Per-user workspace order (sidebar workspace switcher). Additive only; safe to re-run.
-- Split out of feature/workspace-revamp 3df1187 (20261209000000_workspace_prefs.sql, part 2) so it
-- can ship without the game-mode feature flags. Each user sees and writes only their own rows, so
-- other members and owners can't see or change someone's ordering.
create table if not exists public.user_workspace_prefs (
  user_id      uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  sort_order   double precision not null,
  primary key (user_id, workspace_id)
);
alter table public.user_workspace_prefs enable row level security;
drop policy if exists "prefs: own rows" on public.user_workspace_prefs;
create policy "prefs: own rows" on public.user_workspace_prefs
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and public.is_member(workspace_id));

-- Save my whole order at once (ids not in my memberships are ignored).
create or replace function public.set_workspace_order(p_ids uuid[])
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
