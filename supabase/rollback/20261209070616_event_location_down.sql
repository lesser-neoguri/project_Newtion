-- Rollback for 20261209070616_event_location.sql. NOT a migration: run by hand only after a decision
-- to roll back. Roll the app back first (the new client selects and writes the location columns).
-- Removes the places people attached to main-calendar events (export first if they matter).
-- Places on page (sub) calendars live in the page body and are not touched; the old client ignores them.
alter table public.calendar_events drop constraint if exists calendar_events_location_check;
alter table public.calendar_events
  drop column if exists location_name,
  drop column if exists location_address,
  drop column if exists location_url;
drop function if exists public.is_allowed_map_url(text);
