-- Rollback for 20261209070554_main_calendar.sql. NOT a migration: run by hand only after a decision to roll
-- back. Roll the app back first (the main calendar block and "/메인 캘린더" call these objects), then run
-- 20261213_down.sql (places), then this file.
-- This deletes every main calendar and its events (export first if they matter). Page (sub) calendars live
-- in the page body and are not touched.
do $$ begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'calendar_events') then
    alter publication supabase_realtime drop table public.calendar_events;
  end if;
end $$;
drop function if exists public.ensure_main_calendar();
drop table if exists public.calendar_events;
drop function if exists public.calendar_events_touch();
drop function if exists public.owns_calendar(uuid);
drop table if exists public.calendars;
