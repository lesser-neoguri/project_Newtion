-- Invite links: each pending invite gets a secret token. Whoever opens /join/<token> while signed in
-- joins the workspace with the invite's role (the invite is then used up). Works whatever email the
-- person signs in with (e.g. GitHub accounts whose email differs from the invited one).
alter table public.workspace_invites
  add column if not exists token text not null default encode(extensions.gen_random_bytes(18), 'hex');
create unique index if not exists workspace_invites_token_idx on public.workspace_invites (token);

-- Only owners may see invites (and so their tokens); before this any member could read them.
drop policy if exists "invites: members read" on public.workspace_invites;
create policy "invites: owners read" on public.workspace_invites
  for select to authenticated using (public.is_owner(workspace_id));

-- What the join page shows before accepting.
create or replace function public.invite_preview(p_token text)
returns table (workspace_id uuid, workspace_name text, workspace_icon text, role public.member_role, inviter text, already_member boolean)
language sql stable security definer set search_path = ''
as $$
  select w.id, w.name, w.icon, i.role, coalesce(p.display_name, ''),
         exists (select 1 from public.workspace_members m where m.workspace_id = w.id and m.user_id = (select auth.uid()))
  from public.workspace_invites i
  join public.workspaces w on w.id = i.workspace_id
  left join public.profiles p on p.id = i.invited_by
  where i.token = p_token;
$$;

create or replace function public.accept_invite(p_token text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare inv public.workspace_invites;
begin
  if (select auth.uid()) is null then raise exception 'sign in first'; end if;
  select * into inv from public.workspace_invites where token = p_token;
  if inv.id is null then raise exception 'invite not found or already used'; end if;
  insert into public.workspace_members (workspace_id, user_id, role)
  values (inv.workspace_id, (select auth.uid()), inv.role)
  on conflict (workspace_id, user_id) do nothing;
  delete from public.workspace_invites where id = inv.id;
  return inv.workspace_id;
end;
$$;

revoke execute on function public.invite_preview(text) from public, anon;
revoke execute on function public.accept_invite(text) from public, anon;
grant execute on function public.invite_preview(text), public.accept_invite(text) to authenticated;
