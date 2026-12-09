-- AI usage: own rows only, writes only through record_ai_usage, admins see per-user/day totals.
-- LOCAL stack + synthetic fixture only; everything is rolled back.
--   docker exec -i supabase_db_<stack> psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/ai_usage_access.sql
\set ON_ERROR_STOP 1
begin;

create temp table t as select
  (select id from auth.users where email='minsu@example.test')    as minsu,
  (select id from auth.users where email='viewer@example.test')   as viewer,
  (select id from auth.users where email='dot@example.test')      as dot,
  (select id from auth.users where email='outsider@example.test') as outsider,
  (select id from public.workspaces where name='Dot 공유(합성)')   as shared,
  (select id from public.workspaces where name='개인 노트(합성)')  as notes;
create temp table results(check_name text, expected text, got text);
grant all on t, results to authenticated, anon;

create function pg_temp.as_user(u uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true),
         set_config('role', 'authenticated', true);
$$;
create function pg_temp.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return 'denied:' || sqlstate; end $$;
create function pg_temp.val(q text) returns text language plpgsql as $$
declare r text; begin execute q into r; return coalesce(r, 'null'); end $$;

-- ---------- minsu records ----------
select pg_temp.as_user(minsu) from t;
insert into results select '민수: 사용량 기록', 'ok',
  pg_temp.try(format('select public.record_ai_usage(''chat'', ''claude-opus-5-5'', 1000, 500, 0, 0, %L)', (select notes from t)));
insert into results select '민수: 모르는 모델도 기록(비용 없음)', 'ok',
  pg_temp.try('select public.record_ai_usage(''tidy'', ''some-future-model'', 10, 10)');
insert into results select '민수: 소속 아닌 워크스페이스는 비워서 기록', 'ok',
  pg_temp.try(format('select public.record_ai_usage(''icon-suggest'', ''claude-opus-5-5'', 1, 1, 0, 0, %L)', gen_random_uuid()));
insert into results select '모르는 기능 이름 거부', 'denied:23514', pg_temp.try('select public.record_ai_usage(''hack'', ''claude-opus-5-5'', 1, 1)');
insert into results select '음수 토큰 거부', 'denied:23514', pg_temp.try('select public.record_ai_usage(''chat'', ''claude-opus-5-5'', -1, 1)');
insert into results select '직접 insert 거부', 'denied:42501',
  pg_temp.try(format('insert into public.ai_usage (user_id, feature, model, input_tokens, output_tokens) values (%L, ''chat'', ''x'', 1, 1)', (select dot from t)));
insert into results select '내 기록 수정 거부', 'denied:42501', pg_temp.try('update public.ai_usage set input_tokens = 0');
insert into results select '내 기록 삭제 거부', 'denied:42501', pg_temp.try('delete from public.ai_usage');
insert into results select '요율표 수정 거부', 'denied:42501', pg_temp.try('update public.ai_rates set input_per_mtok = 0');
insert into results select '민수: 내 기록 3건, 모두 내 id', '3|3',
  pg_temp.val(format('select count(*)::text || ''|'' || count(*) filter (where user_id = %L)::text from public.ai_usage', (select minsu from t)));
insert into results select '워크스페이스: 소속된 곳만 남음', '1',
  pg_temp.val('select count(*)::text from public.ai_usage where workspace_id is not null');
insert into results select '비용: 1000×$4 + 500×$20 /1M = 0.014, 추정 표시', '0.014000|true',
  pg_temp.val('select cost_usd::text || ''|'' || estimated::text from public.my_ai_usage(30) where feature = ''chat''');
insert into results select '요율 없는 모델: 비용 없음으로 집계', 'null|1',
  pg_temp.val('select coalesce(cost_usd::text, ''null'') || ''|'' || unpriced::text from public.my_ai_usage(30) where feature = ''tidy''');
insert into results select '민수: 관리자 아님 → 관리자 집계 거부', 'denied:42501', pg_temp.try('select * from public.ai_usage_admin_summary(30)');
insert into results select '관리자 명단 조회 거부', 'denied:42501', pg_temp.try('select * from public.app_admins');
insert into results select '내가 관리자인지', 'false', pg_temp.val('select public.is_app_admin()::text');
reset role;

-- ---------- others ----------
select pg_temp.as_user(dot) from t;
select public.record_ai_usage('chat', 'claude-opus-5-5', 2000, 100);
insert into results select 'Dot: 민수 기록 안 보임 (자기 1건만)', '1', pg_temp.val('select count(*)::text from public.ai_usage');
insert into results select 'Dot: 내 사용량 요약에 민수 것 없음', '1', pg_temp.val('select sum(calls)::text from public.my_ai_usage(30)');
reset role;
select pg_temp.as_user(outsider) from t;
insert into results select '외부인: 기록 0', '0', pg_temp.val('select count(*)::text from public.ai_usage');
insert into results select '외부인: 관리자 집계 거부', 'denied:42501', pg_temp.try('select * from public.ai_usage_admin_summary(30)');
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
insert into results select 'anon: 기록 거부', 'denied:42501', pg_temp.try('select public.record_ai_usage(''chat'', ''claude-opus-5-5'', 1, 1)');
insert into results select 'anon: 조회 거부', 'denied:42501', pg_temp.try('select 1 from public.ai_usage');
insert into results select 'anon: 요약 거부', 'denied:42501', pg_temp.try('select * from public.my_ai_usage(30)');
reset role;

-- ---------- rate limit ----------
insert into public.ai_usage (user_id, feature, model, input_tokens, output_tokens)
  select viewer, 'chat', 'claude-opus-5-5', 1, 1 from t, generate_series(1, 300);
select pg_temp.as_user(viewer) from t;
insert into results select '시간당 300건 넘으면 거부', 'denied:54000', pg_temp.try('select public.record_ai_usage(''chat'', ''claude-opus-5-5'', 1, 1)');
reset role;

-- ---------- app admin ----------
insert into public.app_admins (user_id) select outsider from t;
select pg_temp.as_user(outsider) from t;
insert into results select '관리자: 사용자·일 단위 집계만 (민수·Dot·viewer 3명)', '3',
  pg_temp.val('select count(distinct user_id)::text from public.ai_usage_admin_summary(30)');
insert into results select '관리자: 민수 합계 3건', '3',
  pg_temp.val(format('select sum(calls)::text from public.ai_usage_admin_summary(30) where user_id = %L', (select minsu from t)));
insert into results select '관리자도 원본 행 직접 조회는 자기 것만', '0', pg_temp.val('select count(*)::text from public.ai_usage');
insert into results select '관리자 여부 true', 'true', pg_temp.val('select public.is_app_admin()::text');
reset role;

select check_name, expected, got, case when expected = got then 'ok' else 'FAIL' end as result from results;
do $$ begin
  if exists (select 1 from results where expected is distinct from got) then
    raise exception 'ai usage regression: % failing', (select count(*) from results where expected is distinct from got);
  end if;
end $$;
rollback;
