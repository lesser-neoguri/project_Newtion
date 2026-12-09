-- AI usage and cost: each user sees their own; app admins see per-user, per-day totals only.
--
-- * ai_usage keeps token counts per call (feature, model, workspace). It never stores prompts,
--   answers or page content.
-- * Rows are written only by record_ai_usage() (security definer), always as the caller
--   (auth.uid()); no client can insert, edit or delete rows directly. The server routes call it
--   after each AI response. Limits: known features, sane token ranges, 300 calls per user per hour.
-- * Cost = tokens x the model's rate effective on that day (ai_rates). Rates not marked
--   confirmed are shown as "추정" (estimated); a model without a rate shows no cost.
-- * App admins (app_admins, empty by default; who belongs there is the owner's decision) get
--   ai_usage_admin_summary(): per user and day totals only.
-- * Additive only: three new tables, four functions, reference rates for current models.
--
-- Rollback (by hand, after a decision): see supabase/rollback/ai_usage_down.sql

create table if not exists public.ai_rates (
  model                text not null,
  effective_from       date not null,
  input_per_mtok       numeric(10,4) not null check (input_per_mtok >= 0),
  output_per_mtok      numeric(10,4) not null check (output_per_mtok >= 0),
  cache_read_per_mtok  numeric(10,4) not null default 0 check (cache_read_per_mtok >= 0),
  cache_write_per_mtok numeric(10,4) not null default 0 check (cache_write_per_mtok >= 0),
  confirmed            boolean not null default false,
  source               text,
  primary key (model, effective_from)
);
alter table public.ai_rates enable row level security;
revoke all on public.ai_rates from anon, authenticated;
grant select on public.ai_rates to authenticated;
create policy "ai_rates: signed-in read" on public.ai_rates for select to authenticated using (true);

-- Published per-million-token list prices (USD) as of 2026-11; kept unconfirmed ("추정") until the
-- owner checks them against the bill. Cache write is the 5-minute rate (1.25 x input).
insert into public.ai_rates (model, effective_from, input_per_mtok, output_per_mtok, cache_read_per_mtok, cache_write_per_mtok, confirmed, source)
values
  ('claude-opus-5-5',  '2026-01-01', 4,   20,  0.20, 5,      false, 'list price, 2026-11'),
  ('claude-opus-5',    '2026-01-01', 5,   25,  0.50, 6.25,   false, 'list price, 2026-11'),
  ('claude-opus-4-8',  '2026-01-01', 5,   25,  0.50, 6.25,   false, 'list price, 2026-11'),
  ('claude-sonnet-5-5','2026-01-01', 2,   10,  0.10, 2.50,   false, 'list price, 2026-11'),
  ('claude-haiku-5-5', '2026-01-01', 0.10, 0.50, 0.01, 0.125, false, 'list price, 2026-11')
on conflict (model, effective_from) do nothing;

create table if not exists public.ai_usage (
  id                 bigint generated always as identity primary key,
  user_id            uuid not null references auth.users (id) on delete cascade,
  workspace_id       uuid references public.workspaces (id) on delete set null,
  feature            text not null check (feature in ('tidy', 'chat', 'icon-suggest', 'search-ai', 'page-ask', 'schedule-ai')),
  model              text not null check (char_length(model) between 1 and 100),
  input_tokens       integer not null check (input_tokens between 0 and 5000000),
  output_tokens      integer not null check (output_tokens between 0 and 1000000),
  cache_read_tokens  integer not null default 0 check (cache_read_tokens between 0 and 5000000),
  cache_write_tokens integer not null default 0 check (cache_write_tokens between 0 and 5000000),
  created_at         timestamptz not null default now()
);
create index if not exists ai_usage_user_time on public.ai_usage (user_id, created_at desc);
create index if not exists ai_usage_time on public.ai_usage (created_at);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;
grant select on public.ai_usage to authenticated;
create policy "ai_usage: own rows" on public.ai_usage for select to authenticated using (user_id = (select auth.uid()));

create table if not exists public.app_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.app_admins enable row level security;
revoke all on public.app_admins from anon, authenticated;   -- no client access at all

create or replace function public.is_app_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_admins a where a.user_id = (select auth.uid()));
$$;
revoke all on function public.is_app_admin() from public, anon;
grant execute on function public.is_app_admin() to authenticated;

create or replace function public.record_ai_usage(
  p_feature text, p_model text, p_input integer, p_output integer,
  p_cache_read integer default 0, p_cache_write integer default 0, p_workspace uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  ws uuid := p_workspace;
begin
  if uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if (select count(*) from public.ai_usage u where u.user_id = uid and u.created_at > now() - interval '1 hour') >= 300 then
    raise exception 'too many AI calls recorded this hour' using errcode = '54000';
  end if;
  -- only a workspace the caller belongs to is attached
  if ws is not null and not exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = uid) then
    ws := null;
  end if;
  insert into public.ai_usage (user_id, workspace_id, feature, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
  values (uid, ws, p_feature, left(p_model, 100), coalesce(p_input, 0), coalesce(p_output, 0), coalesce(p_cache_read, 0), coalesce(p_cache_write, 0));
end;
$$;
revoke all on function public.record_ai_usage(text, text, integer, integer, integer, integer, uuid) from public, anon;
grant execute on function public.record_ai_usage(text, text, integer, integer, integer, integer, uuid) to authenticated;

-- Cost of one row at the rate in effect that day (null when the model has no rate).
create or replace function public.ai_row_cost(u public.ai_usage)
returns table (cost_usd numeric, estimated boolean) language sql stable set search_path = '' as $$
  select round((u.input_tokens * r.input_per_mtok + u.output_tokens * r.output_per_mtok
              + u.cache_read_tokens * r.cache_read_per_mtok + u.cache_write_tokens * r.cache_write_per_mtok) / 1000000.0, 6),
         not r.confirmed
    from public.ai_rates r
   where r.model = u.model and r.effective_from <= (u.created_at at time zone 'Asia/Seoul')::date
   order by r.effective_from desc
   limit 1;
$$;
revoke all on function public.ai_row_cost(public.ai_usage) from public, anon;
grant execute on function public.ai_row_cost(public.ai_usage) to authenticated;

-- My usage per day / feature / model (RLS limits rows to the caller).
create or replace function public.my_ai_usage(p_days integer default 30)
returns table (day date, feature text, model text, calls bigint, input_tokens bigint, output_tokens bigint,
               cache_read_tokens bigint, cache_write_tokens bigint, cost_usd numeric, estimated boolean, unpriced bigint)
language sql stable security invoker set search_path = '' as $$
  select (u.created_at at time zone 'Asia/Seoul')::date, u.feature, u.model, count(*),
         sum(u.input_tokens), sum(u.output_tokens), sum(u.cache_read_tokens), sum(u.cache_write_tokens),
         sum(c.cost_usd), coalesce(bool_or(c.estimated), false), count(*) filter (where c.cost_usd is null)
    from public.ai_usage u
    left join lateral public.ai_row_cost(u) c on true
   where u.user_id = (select auth.uid())
     and u.created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 366))
   group by 1, 2, 3
   order by 1 desc, 2, 3;
$$;
revoke all on function public.my_ai_usage(integer) from public, anon;
grant execute on function public.my_ai_usage(integer) to authenticated;

-- App admins: totals per user and day only (no per-call rows, no content).
create or replace function public.ai_usage_admin_summary(p_days integer default 30)
returns table (day date, user_id uuid, display_name text, calls bigint, input_tokens bigint, output_tokens bigint,
               cost_usd numeric, estimated boolean, unpriced bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_app_admin() then raise exception 'app admins only' using errcode = '42501'; end if;
  return query
  select (u.created_at at time zone 'Asia/Seoul')::date, u.user_id, max(p.display_name), count(*),
         sum(u.input_tokens)::bigint, sum(u.output_tokens)::bigint,
         sum(c.cost_usd), coalesce(bool_or(c.estimated), false), count(*) filter (where c.cost_usd is null)
    from public.ai_usage u
    left join public.profiles p on p.id = u.user_id
    left join lateral public.ai_row_cost(u) c on true
   where u.created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 366))
   group by 1, 2
   order by 1 desc, 2;
end;
$$;
revoke all on function public.ai_usage_admin_summary(integer) from public, anon;
grant execute on function public.ai_usage_admin_summary(integer) to authenticated;
