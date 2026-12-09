-- Allow/deny regression for per-user workspace order (migration 20261208100000_workspace_order.sql).
-- LOCAL stack + synthetic users (minsu/dot/outsider@example.test, e2e/reset-local.sh); everything is rolled back.
--   docker exec -i supabase_db_<stack> psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/workspace_order_access.sql
\set ON_ERROR_STOP 1
begin;

create temp table t as select
  (select id from auth.users where email='minsu@example.test')    as minsu,
  (select id from auth.users where email='dot@example.test')      as dot,
  (select id from auth.users where email='outsider@example.test') as outsider;
create temp table results(check_name text, expected text, got text);
grant all on t, results to authenticated, anon;

create function pg_temp.as_user(u uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true),
         set_config('role', 'authenticated', true);
$$;
create function pg_temp.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok';
exception when others then return 'denied:' || sqlstate;
end $$;
create function pg_temp.rows(q text) returns text language plpgsql as $$
declare n int; begin execute 'select count(*) from (' || q || ') x' into n; return n::text; end $$;
create function pg_temp.affected(q text) returns text language plpgsql as $$
declare n int; begin execute q; get diagnostics n = row_count; return n::text; end $$;

-- synthetic workspaces (fixed for the whole test)
create temp table w as
  select (select id from public.workspaces where name='개인 노트(합성)')  as notes,
         (select id from public.workspaces where name='세 번째(합성)')    as third,
         (select id from public.workspaces where name='Dot 공유(합성)')   as shared;
grant all on w to authenticated, anon;
-- start clean for these users (inside the rolled-back transaction)
delete from public.user_workspace_prefs where user_id in (select minsu from t union select dot from t union select outsider from t);

-- ---------- minsu saves an order ----------
select pg_temp.as_user(minsu) from t;
insert into results select '민수: 내 순서 저장(RPC)', 'ok',
  pg_temp.try(format('select public.set_workspace_order(array[%L,%L,%L]::uuid[])', (select third from w), (select shared from w), (select notes from w)));
insert into results select '민수: 내 순서 3행', '3', pg_temp.rows('select * from public.user_workspace_prefs');
insert into results select '민수: 첫 번째는 세 번째(합성)', 'true',
  ((select workspace_id from public.user_workspace_prefs order by sort_order limit 1) = (select third from w))::text;
select public.set_workspace_order(array[(select notes from w),(select third from w),(select shared from w)]);
insert into results select '민수: 다시 저장하면 덮어씀(행 수 그대로)', '3', pg_temp.rows('select * from public.user_workspace_prefs');
select public.set_workspace_order(array[gen_random_uuid()]);
insert into results select '민수: 멤버 아닌 워크스페이스 id는 무시', '3', pg_temp.rows('select * from public.user_workspace_prefs');
reset role;
create temp table minsu_before as select * from public.user_workspace_prefs where user_id = (select minsu from t);
grant all on minsu_before to authenticated;

-- ---------- dot: own order only ----------
select pg_temp.as_user(dot) from t;
insert into results select 'Dot: 민수 행이 안 보임', '0', pg_temp.rows('select * from public.user_workspace_prefs');
insert into results select 'Dot: 내 순서 저장', 'ok',
  pg_temp.try(format('select public.set_workspace_order(array[%L]::uuid[])', (select shared from w)));
insert into results select 'Dot: 내 행 1개만 보임', '1', pg_temp.rows('select * from public.user_workspace_prefs');
insert into results select 'Dot: 민수 이름으로 행 쓰기 거부', 'denied:42501',
  pg_temp.try(format('insert into public.user_workspace_prefs values (%L,%L,0)', (select minsu from t), (select shared from w)));
insert into results select 'Dot: 민수 행 수정 0건', '0',
  pg_temp.affected(format('update public.user_workspace_prefs set sort_order = 99 where user_id = %L', (select minsu from t)));
insert into results select 'Dot: 민수 행 삭제 0건', '0',
  pg_temp.affected(format('delete from public.user_workspace_prefs where user_id = %L', (select minsu from t)));
insert into results select 'Dot: 내 행의 user_id를 민수로 바꾸기 거부', 'denied:42501',
  pg_temp.try(format('update public.user_workspace_prefs set user_id = %L', (select minsu from t)));
insert into results select 'Dot: 멤버 아닌 워크스페이스로 행 추가 거부', 'denied:42501',
  pg_temp.try(format('insert into public.user_workspace_prefs values (%L,%L,5)', (select dot from t), (select notes from w)));
select public.set_workspace_order(array[(select notes from w),(select third from w),(select shared from w)]);
insert into results select 'Dot: RPC로 남의(비멤버) 워크스페이스 넣어도 무시', '1', pg_temp.rows('select * from public.user_workspace_prefs');
reset role;
insert into results select '민수 순서는 Dot 작업 뒤에도 그대로', '0', pg_temp.rows(
  format($q$ (select workspace_id, sort_order from public.user_workspace_prefs where user_id = %L
             except select workspace_id, sort_order from minsu_before)
          union all (select workspace_id, sort_order from minsu_before
             except select workspace_id, sort_order from public.user_workspace_prefs where user_id = %L) $q$,
         (select minsu from t), (select minsu from t)));

-- ---------- minsu reorders again: Dot's row unchanged ----------
create temp table dot_before as select * from public.user_workspace_prefs where user_id = (select dot from t);
grant all on dot_before to authenticated;
select pg_temp.as_user(minsu) from t;
select public.set_workspace_order(array[(select shared from w),(select notes from w),(select third from w)]);
reset role;
insert into results select 'Dot 순서는 민수 재정렬 뒤에도 그대로', 'true',
  ((select array_agg(workspace_id::text || sort_order order by workspace_id) from public.user_workspace_prefs where user_id = (select dot from t))
   = (select array_agg(workspace_id::text || sort_order order by workspace_id) from dot_before))::text;

-- ---------- outsider / anon ----------
select pg_temp.as_user(outsider) from t;
insert into results select '외부인: 아무 행도 안 보임', '0', pg_temp.rows('select * from public.user_workspace_prefs');
insert into results select '외부인: 남의 워크스페이스로 행 추가 거부', 'denied:42501',
  pg_temp.try(format('insert into public.user_workspace_prefs values (%L,%L,1)', (select outsider from t), (select shared from w)));
reset role;
set local role anon;
insert into results select '비로그인: 테이블 읽기 0행 또는 거부', 'true',
  (pg_temp.try('select * from public.user_workspace_prefs') like 'denied:%'
   or pg_temp.rows('select * from public.user_workspace_prefs') = '0')::text;
insert into results select '비로그인: RPC 실행 거부', 'denied:42501',
  pg_temp.try('select public.set_workspace_order(array[]::uuid[])');
reset role;

select check_name, expected, got, case when expected = got then 'ok' else 'FAIL' end as result from results;
do $$ begin
  if exists (select 1 from results where expected is distinct from got) then
    raise exception 'workspace order regression: % failing', (select count(*) from results where expected is distinct from got);
  end if;
end $$;
rollback;
