-- Progress log for shared task boards: the card (a database row: title, status, assignee, due date,
-- body) is separate from its history (this table, append-only).
--
-- * Opt-in per database: db_schema.progressLog = true (the "진행 공유 보드" template sets it).
--   Existing databases are untouched and log nothing.
-- * Changes to status / select / person / date properties are logged by a trigger, so every path is
--   covered the same way: board drag, table edit, row page, MCP (e.g. an agent such as Dot).
-- * Members of the workspace read the log; editors add notes as themselves; nobody edits or deletes
--   entries (no policies for update/delete, privileges revoked).
-- Additive only.

create table if not exists public.row_progress (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  row_id       uuid not null references public.pages (id) on delete cascade,
  author_id    uuid default auth.uid() references auth.users (id) on delete set null,
  actor_kind   text not null default 'user' check (actor_kind in ('user', 'mcp')),
  kind         text not null default 'note' check (kind in ('note', 'change', 'created')),
  prop_id      text,
  from_value   jsonb,
  to_value     jsonb,
  body         text check (char_length(body) <= 2000),
  created_at   timestamptz not null default now(),
  check (kind <> 'note' or char_length(btrim(body)) > 0),
  check (kind <> 'change' or prop_id is not null)
);
create index if not exists row_progress_row on public.row_progress (row_id, created_at desc);
create index if not exists row_progress_ws on public.row_progress (workspace_id);

alter table public.row_progress enable row level security;
revoke all on public.row_progress from anon;
revoke update, delete, truncate on public.row_progress from authenticated;
-- clients insert notes only, as themselves, with the server's clock
revoke insert on public.row_progress from authenticated;
grant insert (workspace_id, row_id, body, kind) on public.row_progress to authenticated;

create policy "progress: members read" on public.row_progress
  for select to authenticated using (public.is_member(workspace_id));

create policy "progress: editors add notes" on public.row_progress
  for insert to authenticated
  with check (
    kind = 'note'
    and author_id = (select auth.uid())
    and actor_kind = 'user'
    and public.can_edit(workspace_id)
    and exists (
      select 1 from public.pages r join public.pages db on db.id = r.parent_id
       where r.id = row_id and r.kind = 'row' and r.workspace_id = row_progress.workspace_id
         and coalesce((db.db_schema ->> 'progressLog')::boolean, false)
    )
  );

-- Who did it: a signed-in user (app), or the MCP token's user (auth.uid() is null in MCP RPCs,
-- which set pages.updated_by themselves).
create or replace function public.log_row_progress()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  sch jsonb;
  p jsonb;
  actor uuid := coalesce((select auth.uid()), new.updated_by);
  via text := case when (select auth.uid()) is null then 'mcp' else 'user' end;
begin
  if new.kind <> 'row' or new.parent_id is null then return new; end if;
  select db_schema into sch from public.pages where id = new.parent_id;
  if not coalesce((sch ->> 'progressLog')::boolean, false) then return new; end if;

  if tg_op = 'INSERT' then
    insert into public.row_progress (workspace_id, row_id, author_id, actor_kind, kind)
    values (new.workspace_id, new.id, actor, via, 'created');
    return new;
  end if;

  if old.properties is not distinct from new.properties then return new; end if;
  for p in select * from jsonb_array_elements(coalesce(sch -> 'properties', '[]'::jsonb)) loop
    if p ->> 'type' in ('status', 'select', 'person', 'date')
       and (old.properties -> (p ->> 'id')) is distinct from (new.properties -> (p ->> 'id')) then
      insert into public.row_progress (workspace_id, row_id, author_id, actor_kind, kind, prop_id, from_value, to_value)
      values (new.workspace_id, new.id, actor, via, 'change', p ->> 'id',
              old.properties -> (p ->> 'id'), new.properties -> (p ->> 'id'));
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function public.log_row_progress() from public, anon, authenticated;

drop trigger if exists pages_log_row_progress on public.pages;
create trigger pages_log_row_progress
  after insert or update of properties on public.pages
  for each row execute function public.log_row_progress();

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.row_progress;
  end if;
exception when duplicate_object then null;
end $$;
