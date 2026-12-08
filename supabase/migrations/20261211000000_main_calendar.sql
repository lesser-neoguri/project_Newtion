-- Main calendar: one per user, referenced by id from any number of "main calendar" blocks.
--
-- * Owner-only. RLS lets nobody but the owner read or change the calendar or its events, so a main
--   calendar block on a shared page never reveals the owner's schedule (others see a placeholder).
-- * Sub calendars are unchanged: the existing `calendar` block keeps its events inside the block
--   (page access rules) and is never synced anywhere. Nothing is migrated automatically.
-- * Times are wall-clock values in the calendar's time zone (default Asia/Seoul), like the block.
-- * Origin (`source`) and sync status (`sync_state`) are separate columns. External sync is not
--   connected yet; the columns, the de-duplication key and the version counter exist so it can be
--   added without changing the data model. `ics` rows are read-only for clients.
-- Additive only.

create table if not exists public.calendars (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text not null default 'main' check (kind in ('main')),
  name       text not null default '메인 캘린더' check (char_length(name) between 1 and 80),
  tz         text not null default 'Asia/Seoul',
  created_at timestamptz not null default now()
);
create unique index if not exists calendars_one_main_per_user on public.calendars (owner_id) where kind = 'main';

create table if not exists public.calendar_events (
  id                  uuid primary key default gen_random_uuid(),
  calendar_id         uuid not null references public.calendars (id) on delete cascade,
  title               text not null check (char_length(btrim(title)) between 1 and 200),
  start_date          date not null,
  end_date            date not null,             -- inclusive last day (same as start for one day)
  all_day             boolean not null default true,
  start_time          time,                      -- wall clock in calendars.tz (timed events only)
  end_time            time,
  status              text not null default 'confirmed' check (status in ('confirmed', 'tentative')),
  note                text check (char_length(note) <= 2000),
  source              text not null default 'newtion' check (source in ('newtion', 'google', 'ics')),
  sync_state          text not null default 'local'
                        check (sync_state in ('local', 'pending', 'synced', 'conflict', 'error', 'readonly')),
  external_id         text,
  external_etag       text,
  external_updated_at timestamptz,
  version             integer not null default 1,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (end_date >= start_date),
  check (all_day or start_time is not null),
  check (not all_day or (start_time is null and end_time is null)),
  check (end_date > start_date or end_time is null or start_time is null or end_time >= start_time),
  check (source = 'newtion' or external_id is not null),   -- imported rows always carry their key
  check (source <> 'ics' or sync_state = 'readonly')       -- ICS is a read-only feed
);
create index if not exists calendar_events_range on public.calendar_events (calendar_id, start_date, end_date);
-- one row per external event: re-importing the same Google/ICS event can't duplicate it
create unique index if not exists calendar_events_external_key
  on public.calendar_events (calendar_id, source, external_id) where external_id is not null;

-- version + updated_at on every change (clients update with `version = <what they saw>`, so a stale
-- tab or a later sync can't silently overwrite a newer edit)
create or replace function public.calendar_events_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.version := old.version + 1;
  new.updated_at := now();
  -- a user edit of an event that is already in sync needs to be pushed (the sync job, running with
  -- service privileges, sets sync_state itself)
  if (select auth.role()) = 'authenticated' and old.sync_state = 'synced'
     and (new.title, new.start_date, new.end_date, new.all_day, new.start_time, new.end_time, new.status, new.note)
         is distinct from
         (old.title, old.start_date, old.end_date, old.all_day, old.start_time, old.end_time, old.status, old.note) then
    new.sync_state := 'pending';
  end if;
  return new;
end $$;
drop trigger if exists calendar_events_touch on public.calendar_events;
create trigger calendar_events_touch before update on public.calendar_events
  for each row execute function public.calendar_events_touch();

-- signed-in owners only: anonymous requests get no table access at all (not just zero rows)
revoke all on public.calendars, public.calendar_events from anon;

alter table public.calendars enable row level security;
alter table public.calendar_events enable row level security;

create policy "calendars: owner only" on public.calendars
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create or replace function public.owns_calendar(c uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.calendars where id = c and owner_id = (select auth.uid()));
$$;
revoke all on function public.owns_calendar(uuid) from public, anon;
grant execute on function public.owns_calendar(uuid) to authenticated;

create policy "events: owner reads" on public.calendar_events
  for select to authenticated using (public.owns_calendar(calendar_id));
-- clients create app events only; imported (google/ics) rows come from the server-side sync
create policy "events: owner adds app events" on public.calendar_events
  for insert to authenticated
  with check (public.owns_calendar(calendar_id) and source = 'newtion' and sync_state = 'local');
create policy "events: owner edits, not read-only feeds" on public.calendar_events
  for update to authenticated
  using (public.owns_calendar(calendar_id) and source <> 'ics')
  with check (public.owns_calendar(calendar_id) and source <> 'ics');
create policy "events: owner deletes, not read-only feeds" on public.calendar_events
  for delete to authenticated
  using (public.owns_calendar(calendar_id) and source <> 'ics');

-- clients may not rewrite origin/sync bookkeeping
revoke update on public.calendar_events from authenticated;
grant update (title, start_date, end_date, all_day, start_time, end_time, status, note)
  on public.calendar_events to authenticated;

-- My main calendar id (created on first use).
create or replace function public.ensure_main_calendar()
returns uuid language plpgsql security invoker set search_path = '' as $$
declare cid uuid;
begin
  if (select auth.uid()) is null then raise exception 'not signed in'; end if;
  select id into cid from public.calendars where owner_id = (select auth.uid()) and kind = 'main';
  if cid is null then
    insert into public.calendars (owner_id, kind) values ((select auth.uid()), 'main')
      on conflict do nothing returning id into cid;
    if cid is null then
      select id into cid from public.calendars where owner_id = (select auth.uid()) and kind = 'main';
    end if;
  end if;
  return cid;
end $$;
revoke all on function public.ensure_main_calendar() from public, anon;
grant execute on function public.ensure_main_calendar() to authenticated;

-- live updates between blocks/tabs (postgres_changes is filtered by the RLS above)
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.calendar_events;
  end if;
exception when duplicate_object then null;
end $$;
