-- Shared progress boards: the assignee (any "person" property) must be a member of the board's
-- workspace, enforced on the server so every path (app, table edit, row page, MCP RPC) is covered.
--
-- * Only databases with db_schema.progressLog = true are checked; every other database behaves as before.
-- * Only values that are set or changed are checked, so existing cards are never rejected for an
--   old value (e.g. a member who later left the workspace).
-- * Additive only: one function and one BEFORE trigger. No data is read into or written to any table.
--
-- Rollback (by hand, only after a decision to roll back):
--   drop trigger if exists pages_progress_assignee_guard on public.pages;
--   drop function if exists public.progress_assignee_guard();

create or replace function public.progress_assignee_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  sch jsonb;
  p jsonb;
  v jsonb;
begin
  if new.kind <> 'row' or new.parent_id is null then return new; end if;
  select db_schema into sch from public.pages where id = new.parent_id;
  if not coalesce((sch ->> 'progressLog')::boolean, false) then return new; end if;

  for p in select * from jsonb_array_elements(coalesce(sch -> 'properties', '[]'::jsonb)) loop
    continue when p ->> 'type' <> 'person';
    v := new.properties -> (p ->> 'id');
    continue when v is null or v = 'null'::jsonb or v = '""'::jsonb;
    continue when tg_op = 'UPDATE' and v is not distinct from (old.properties -> (p ->> 'id'));
    if jsonb_typeof(v) <> 'string'
       or (v #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or not exists (select 1 from public.workspace_members m
                       where m.workspace_id = new.workspace_id and m.user_id = (v #>> '{}')::uuid) then
      raise exception 'assignee must be a member of this workspace'
        using errcode = '23514', hint = 'progress_assignee_not_member';
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function public.progress_assignee_guard() from public, anon, authenticated;

drop trigger if exists pages_progress_assignee_guard on public.pages;
create trigger pages_progress_assignee_guard
  before insert or update of properties on public.pages
  for each row execute function public.progress_assignee_guard();
