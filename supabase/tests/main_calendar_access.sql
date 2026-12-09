-- Allow/deny regression for the main calendar (migration 20261209070554_main_calendar.sql).
-- LOCAL stack + synthetic fixture only; everything is rolled back.
--   docker exec -i supabase_db_<stack> psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/main_calendar_access.sql
\set ON_ERROR_STOP 1
begin;

create temp table t as select
  (select id from auth.users where email='minsu@example.test')    as minsu,
  (select id from auth.users where email='viewer@example.test')   as viewer,
  (select id from auth.users where email='dot@example.test')      as dot,
  (select id from auth.users where email='outsider@example.test') as outsider;
create temp table results(check_name text, expected text, got text);
grant all on t, results to authenticated, anon;

create function pg_temp.as_user(u uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true),
         set_config('role', 'authenticated', true);
$$;
-- try(sql): 'ok' or the SQLSTATE class of the error
create function pg_temp.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok';
exception when others then return 'denied:' || sqlstate;
end $$;
create function pg_temp.rows(q text) returns text language plpgsql as $$
declare n int; begin execute 'select count(*) from (' || q || ') x' into n; return n::text; end $$;
-- affected(dml): number of rows an UPDATE/DELETE changed under RLS
create function pg_temp.affected(q text) returns text language plpgsql as $$
declare n int; begin execute q; get diagnostics n = row_count; return n::text; end $$;

-- ---------- minsu: main calendar + synthetic events ----------
select pg_temp.as_user(minsu) from t;
create temp table c as select public.ensure_main_calendar() as id;
insert into results select '메인 캘린더는 사용자당 하나 (두 번 호출해도 같은 id)', 'true',
  (public.ensure_main_calendar() = (select id from c))::text;
insert into results select '두 번째 main 직접 생성 거부', 'denied:23505',
  pg_temp.try('insert into public.calendars (kind) values (''main'')');
insert into public.calendar_events (calendar_id, title, start_date, end_date, all_day, status)
  select id, '합성 워크숍(종일·3일)', '2026-12-30', '2027-01-01', true, 'confirmed' from c;
insert into public.calendar_events (calendar_id, title, start_date, end_date, all_day, start_time, end_time, status)
  select id, '합성 야간 배포(자정 넘김)', '2026-12-10', '2026-12-11', false, '23:30', '00:30', 'tentative' from c;
insert into results select '종일 여러 날·자정 넘김 시간 일정 저장', '2',
  pg_temp.rows('select 1 from public.calendar_events');
insert into results select '종료일 < 시작일 거부', 'denied:23514',
  pg_temp.try(format('insert into public.calendar_events (calendar_id,title,start_date,end_date) values (%L,''x'',''2026-12-02'',''2026-12-01'')', (select id from c)));
insert into results select '종일 일정에 시간 거부', 'denied:23514',
  pg_temp.try(format('insert into public.calendar_events (calendar_id,title,start_date,end_date,all_day,start_time) values (%L,''x'',''2026-12-02'',''2026-12-02'',true,''09:00'')', (select id from c)));
insert into results select '클라이언트가 google 출처로 위조 생성 거부', 'denied:42501',
  pg_temp.try(format('insert into public.calendar_events (calendar_id,title,start_date,end_date,source,external_id) values (%L,''x'',''2026-12-02'',''2026-12-02'',''google'',''g1'')', (select id from c)));
insert into results select '클라이언트가 동기화 상태 변경 거부', 'denied:42501',
  pg_temp.try('update public.calendar_events set sync_state = ''synced''');
update public.calendar_events set note = '메모' where title like '합성 워크숍%';
insert into results select '버전: 수정마다 1 증가', '2',
  (select version::text from public.calendar_events where title like '합성 워크숍%');
insert into results select '낡은 버전 기준 수정은 0행 (충돌 보호)', '0',
  pg_temp.affected($q$ update public.calendar_events set title = '덮어쓰기' where title like '합성 워크숍%' and version = 1 $q$);
reset role;

-- server-side import rows (as the sync job would, with service privileges)
insert into public.calendar_events (calendar_id, title, start_date, end_date, source, sync_state, external_id)
  select id, '합성 구글 일정', '2026-12-15', '2026-12-15', 'google', 'synced', 'g-evt-1' from c;
insert into public.calendar_events (calendar_id, title, start_date, end_date, source, sync_state, external_id)
  select id, '합성 iCloud 구독', '2026-12-16', '2026-12-16', 'ics', 'readonly', 'ics-uid-1' from c;
insert into results select '같은 외부 일정 재가져오기는 중복 거부', 'denied:23505',
  pg_temp.try(format('insert into public.calendar_events (calendar_id,title,start_date,end_date,source,sync_state,external_id) values (%L,''dup'',''2026-12-15'',''2026-12-15'',''google'',''synced'',''g-evt-1'')', (select id from c)));
insert into results select 'ICS는 readonly 외 상태 불가', 'denied:23514',
  pg_temp.try(format('insert into public.calendar_events (calendar_id,title,start_date,end_date,source,sync_state,external_id) values (%L,''x'',''2026-12-15'',''2026-12-15'',''ics'',''synced'',''u2'')', (select id from c)));

select pg_temp.as_user(minsu) from t;
insert into results select '소유자: ICS 일정 수정 불가 (0행)', '0',
  pg_temp.affected($q$ update public.calendar_events set title = 'x' where source = 'ics' $q$);
insert into results select '소유자: ICS 일정 삭제 불가 (0행)', '0',
  pg_temp.affected($q$ delete from public.calendar_events where source = 'ics' $q$);
insert into results select '소유자: 구글 출처 일정은 앱에서 수정 가능', '1',
  pg_temp.affected($q$ update public.calendar_events set title = '합성 구글 일정(수정)' where source = 'google' $q$);
insert into results select '소유자: 전체 4건 조회', '4', pg_temp.rows('select 1 from public.calendar_events');
insert into results select '동기화된 일정을 사용자가 고치면 sync_state=pending (출처는 google 유지)', 'google|pending',
  (select source || '|' || sync_state from public.calendar_events where external_id = 'g-evt-1');
reset role;

-- ---------- everyone else: nothing visible, nothing writable ----------
create function pg_temp.others(who text, u uuid) returns void language plpgsql as $$
declare cid uuid := (select id from c);
begin
  perform pg_temp.as_user(u);
  insert into results values
    (who || ': 캘린더 조회 0', '0', pg_temp.rows('select 1 from public.calendars where id = ' || quote_literal(cid))),
    (who || ': 일정 조회 0', '0', pg_temp.rows('select 1 from public.calendar_events')),
    (who || ': 남의 캘린더에 일정 추가 거부', 'denied:42501',
      pg_temp.try(format('insert into public.calendar_events (calendar_id,title,start_date,end_date) values (%L,''침입'',''2026-12-02'',''2026-12-02'')', cid))),
    (who || ': 남의 일정 수정 0행', '0',
      pg_temp.affected('update public.calendar_events set title = ''x''')),
    (who || ': 남의 일정 삭제 0행', '0',
      pg_temp.affected('delete from public.calendar_events')),
    (who || ': owns_calendar = false', 'false', public.owns_calendar(cid)::text);
  reset role;
end $$;
select pg_temp.others('Dot(공유 워크스페이스 동료)', dot) from t;
select pg_temp.others('viewer(같은 워크스페이스)', viewer) from t;
select pg_temp.others('외부인', outsider) from t;

set local role anon;
insert into results select 'anon: 일정 조회 거부', 'denied:42501', pg_temp.try('select 1 from public.calendar_events');
reset role;

select check_name, expected, got, case when expected = got then 'ok' else 'FAIL' end as result from results;
do $$ begin
  if exists (select 1 from results where expected is distinct from got) then
    raise exception 'main calendar access regression: % failing', (select count(*) from results where expected is distinct from got);
  end if;
end $$;
rollback;
