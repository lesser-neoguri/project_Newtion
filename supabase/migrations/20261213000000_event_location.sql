-- Places on main-calendar events: name, address and an optional Google/Apple Maps link.
--
-- * Additive only: three nullable columns on calendar_events (all existing rows stay null).
-- * The link must be HTTPS on an explicit map host + path — the same allowlist as
--   src/lib/map-links.ts (checkMapUrl). This guards direct REST writes; the app checks first.
-- * Nothing on the server ever requests these URLs (no previews, no short-link resolution).
-- * Access is unchanged: owner-only RLS from 20261211000000_main_calendar.sql applies to the new
--   columns. Sync policy unchanged: places are not sent to Google and are not imported from it,
--   and changing only the place does not mark a synced event as pending.

alter table public.calendar_events
  add column if not exists location_name    text,
  add column if not exists location_address text,
  add column if not exists location_url     text;

create or replace function public.is_allowed_map_url(u text)
returns boolean language sql immutable parallel safe set search_path = '' as $$
  select u is not null
     and length(u) <= 2048
     and u !~ '[[:space:][:cntrl:]\\]'
     and u !~* '/(\.|%2e){1,2}(/|[?#]|$)'          -- no dot segments (".." could climb out of /maps)
     and (
          u ~ '^https://(www\.)?google\.(com|co\.kr)/maps([/?#]|$)'
       or u ~ '^https://maps\.google\.(com|co\.kr)/(maps([/?#]|$)|[?#]|$)'
       or u ~ '^https://maps\.app\.goo\.gl/[A-Za-z0-9_-]{1,64}([?#]|$)'
       or u ~ '^https://maps\.apple\.com/((place|directions|search)([?#]|$)|p/[A-Za-z0-9_.~-]{1,64}([?#]|$)|[?#]|$)'
       or u ~ '^https://maps\.apple/p/[A-Za-z0-9_.~-]{1,64}([?#]|$)'
     );
$$;

alter table public.calendar_events drop constraint if exists calendar_events_location_check;
alter table public.calendar_events add constraint calendar_events_location_check check (
      (location_name    is null or char_length(location_name)    between 1 and 100)
  and (location_address is null or char_length(location_address) between 1 and 200)
  and (location_url     is null or public.is_allowed_map_url(location_url))
);

-- owners may edit the place like the other content columns (origin/sync bookkeeping stays server-only)
grant update (location_name, location_address, location_url) on public.calendar_events to authenticated;
