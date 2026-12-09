-- Allow/deny regression for places on main-calendar events (migration 20261209070616_event_location.sql).
-- LOCAL stack + synthetic fixture + synthetic places only; everything is rolled back.
--   docker exec -i supabase_db_<stack> psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/event_location_access.sql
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
create function pg_temp.set_url(u text) returns text language sql as $$
  select pg_temp.try(format('update public.calendar_events set location_url = %L where title = %L', u, '합성 점심'));
$$;

-- ---------- minsu: own event with a synthetic place ----------
select pg_temp.as_user(minsu) from t;
create temp table c as select public.ensure_main_calendar() as id;
grant all on c to authenticated;
insert into results select '장소명·주소·Google 링크와 함께 저장', 'ok',
  pg_temp.try(format($q$ insert into public.calendar_events (calendar_id,title,start_date,end_date,all_day,start_time,end_time,status,location_name,location_address,location_url)
    values (%L,'합성 점심','2026-12-10','2026-12-10',false,'12:00','13:00','confirmed','합성 식당','서울 합성구 예시로 1',
            'https://www.google.com/maps/search/?api=1&query=%%ED%%95%%A9%%EC%%84%%B1') $q$, (select id from c)));

-- allowed forms
insert into results select 'Google 공유 단축 링크 허용', 'ok', pg_temp.set_url('https://maps.app.goo.gl/AbCdEf123');
insert into results select 'Apple 지도 링크 허용', 'ok', pg_temp.set_url('https://maps.apple.com/?q=synthetic');
insert into results select 'Apple place 경로 허용', 'ok', pg_temp.set_url('https://maps.apple.com/place?address=Seoul');
insert into results select 'google.co.kr/maps 허용', 'ok', pg_temp.set_url('https://www.google.co.kr/maps/place/x');
insert into results select '링크 지우기(null) 허용', 'ok', pg_temp.try($q$ update public.calendar_events set location_url = null where title = '합성 점심' $q$);

-- refused forms (check constraint, SQLSTATE 23514)
insert into results select 'http 거부',                      'denied:23514', pg_temp.set_url('http://www.google.com/maps');
insert into results select '다른 도메인 거부',                'denied:23514', pg_temp.set_url('https://evil.example/maps');
insert into results select '닮은 도메인 거부',                'denied:23514', pg_temp.set_url('https://www.google.com.evil.example/maps');
insert into results select '계정정보(@) 거부',                'denied:23514', pg_temp.set_url('https://www.google.com@evil.example/maps');
insert into results select '포트 거부',                       'denied:23514', pg_temp.set_url('https://www.google.com:8443/maps');
insert into results select 'google.com/url 리디렉터 거부',    'denied:23514', pg_temp.set_url('https://www.google.com/url?q=https://evil.example');
insert into results select '지도 아닌 경로 거부',             'denied:23514', pg_temp.set_url('https://www.google.com/search?q=x');
insert into results select '점 경로(..) 거부',                'denied:23514', pg_temp.set_url('https://www.google.com/maps/../url?q=x');
insert into results select '인코딩된 점 경로 거부',           'denied:23514', pg_temp.set_url('https://www.google.com/maps/%2e%2e/url?q=x');
insert into results select '공백 거부',                       'denied:23514', pg_temp.set_url('https://www.google.com/maps x');
insert into results select '역슬래시 거부',                   'denied:23514', pg_temp.set_url('https://evil.example\@www.google.com/maps');
insert into results select 'javascript: 거부',                'denied:23514', pg_temp.set_url('javascript:alert(1)');
insert into results select 'goo.gl(폐기된 단축) 거부',        'denied:23514', pg_temp.set_url('https://goo.gl/maps/AbC');
insert into results select '2048자 초과 거부',                'denied:23514', pg_temp.set_url('https://www.google.com/maps?' || repeat('a', 2100));
insert into results select '빈 장소명 거부(없으면 null)',     'denied:23514', pg_temp.try($q$ update public.calendar_events set location_name = '' where title = '합성 점심' $q$);
insert into results select '장소명 100자 초과 거부',          'denied:23514', pg_temp.try($q$ update public.calendar_events set location_name = repeat('가', 101) where title = '합성 점심' $q$);

-- policy unchanged: place edits keep sync bookkeeping server-only
insert into results select '장소 수정은 출처·동기화 상태를 바꾸지 않음', 'newtion/local',
  (select source || '/' || sync_state from public.calendar_events where title = '합성 점심');
insert into results select '클라이언트가 동기화 상태 변경은 여전히 거부', 'denied:42501',
  pg_temp.try($q$ update public.calendar_events set sync_state = 'synced' $q$);
reset role;

-- a synced Google event: changing only its place does not mark it pending (places are not synced)
insert into public.calendar_events (calendar_id, title, start_date, end_date, source, sync_state, external_id)
  select id, '합성 구글 일정', '2026-12-15', '2026-12-15', 'google', 'synced', 'g-loc-1' from c;
select pg_temp.as_user(minsu) from t;
update public.calendar_events set location_name = '합성 장소' where title = '합성 구글 일정';
insert into results select '동기화된 일정의 장소만 수정 → synced 유지', 'synced',
  (select sync_state from public.calendar_events where title = '합성 구글 일정');
reset role;

-- ---------- others: the place is as private as the rest of the event ----------
create function pg_temp.others(label text, u uuid) returns void language plpgsql as $$
begin
  perform pg_temp.as_user(u);
  insert into results values (label || ': 장소 포함 일정 0행', '0',
    pg_temp.rows($q$ select location_name, location_address, location_url from public.calendar_events $q$));
  insert into results values (label || ': 남의 일정 장소 수정 0행', '0',
    pg_temp.affected($q$ update public.calendar_events set location_name = '침입' $q$));
  insert into results values (label || ': 남의 캘린더에 링크 넣기 거부', 'denied:42501',
    pg_temp.try(format($q$ insert into public.calendar_events (calendar_id,title,start_date,end_date,location_url) values (%L,'x','2026-12-10','2026-12-10','https://maps.apple.com/?q=x') $q$, (select id from c))));
  perform set_config('role', 'postgres', true);
end $$;
select pg_temp.others('Dot(공유 워크스페이스 편집자)', dot) from t;
select pg_temp.others('외부인', outsider) from t;

set local role anon;
insert into results select 'anon: 장소 조회 거부', 'denied:42501', pg_temp.try('select location_name from public.calendar_events');
reset role;

-- the allowlist function itself (pure)
insert into results select 'is_allowed_map_url: maps.apple/p 단축 허용', 'true', public.is_allowed_map_url('https://maps.apple/p/AbC.d-1')::text;
insert into results select 'is_allowed_map_url: 대문자 스킴은 앱이 정규화한 뒤에만', 'false', public.is_allowed_map_url('HTTPS://maps.apple.com/?q=x')::text;

select check_name, expected, got, case when expected = got then 'ok' else 'FAIL' end as result from results;
do $$ begin
  if exists (select 1 from results where expected is distinct from got) then
    raise exception 'event location regression: % failing', (select count(*) from results where expected is distinct from got);
  end if;
end $$;
rollback;
