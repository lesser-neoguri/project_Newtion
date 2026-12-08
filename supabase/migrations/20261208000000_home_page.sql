-- Workspace home is a real page (editable body, comments, versions). Its body starts with a
-- page-grid block that shows the top-level pages as cards, in sidebar order.
alter table public.workspaces add column if not exists home_page_id uuid references public.pages (id) on delete set null;

create or replace function public.ensure_home_page(p_workspace uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare home uuid;
begin
  if not public.is_member(p_workspace) then raise exception 'not a member'; end if;
  select home_page_id into home from public.workspaces where id = p_workspace for update;
  if home is not null and exists (select 1 from public.pages where id = home and archived_at is null) then
    return home;
  end if;
  if not public.can_edit(p_workspace) then return null; end if;
  insert into public.pages (workspace_id, parent_id, kind, title, icon, content, created_by, updated_by, position)
  values (p_workspace, null, 'doc', '홈', '🏠',
    jsonb_build_array(
      jsonb_build_object('type', 'paragraph', 'content', jsonb_build_array()),
      jsonb_build_object('type', 'pageGrid', 'props', jsonb_build_object('data', '{"parent":"root"}')),
      jsonb_build_object('type', 'paragraph', 'content', jsonb_build_array())),
    (select auth.uid()), (select auth.uid()), -1)
  returning id into home;
  update public.workspaces set home_page_id = home where id = p_workspace;
  return home;
end;
$$;
revoke execute on function public.ensure_home_page(uuid) from public, anon;
grant execute on function public.ensure_home_page(uuid) to authenticated;
