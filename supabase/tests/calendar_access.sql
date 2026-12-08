-- Access test for calendar blocks (synthetic data only). Calendar events live in the page body
-- (pages.content / ydoc, plus version snapshots and branches), so they must follow page access:
-- only members of the page's workspace read them, only editors change them, nobody else sees them,
-- including through the MCP (AI tool) functions.
--
-- Run against a LOCAL database with all migrations applied (never production):
--   psql -v ON_ERROR_STOP=1 -d <local db> -f supabase/tests/calendar_access.sql
-- Every check raises an error on failure; the script ends with "ALL CALENDAR ACCESS CHECKS PASSED".
-- Everything runs in one transaction and is rolled back.

\set QUIET on
\pset tuples_only on
begin;

-- ---------- synthetic users ----------
insert into auth.users (id, email, raw_user_meta_data) values
  ('a0000000-0000-0000-0000-00000000000a', 'minsu@example.test', '{"display_name":"민수(합성)"}'),
  ('b0000000-0000-0000-0000-00000000000b', 'jieun@example.test', '{"display_name":"지은(합성)"}'),
  ('c0000000-0000-0000-0000-00000000000c', 'hana@example.test',  '{"display_name":"하나(합성)"}');

create function pg_temp.act_as(uid uuid) returns void language plpgsql as $$
begin
  if uid is null then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    execute 'set local role anon';
  else
    perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
  end if;
end $$;
create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FAIL: %', what; end if;
  raise notice 'ok  %', what;
end $$;

-- ---------- setup (as the users themselves, through the app's own RPCs) ----------
select pg_temp.act_as('a0000000-0000-0000-0000-00000000000a');
select set_config('t.personal', public.create_workspace('개인용(합성)', '🗓️')::text, true);
select set_config('t.shared',   public.create_workspace('공유(합성)', '🤝')::text, true);
select set_config('t.cal_events', $j${"tz":"Asia/Seoul","events":[
  {"id":"e1","title":"치과 예약(합성)","date":"2027-01-12","allDay":false,"start":"14:00","end":"15:00","status":"confirmed"},
  {"id":"e2","title":"가족 여행 후보(합성)","date":"2027-01-20","endDate":"2027-01-22","allDay":true,"status":"tentative"}]}$j$, true);
insert into public.pages (workspace_id, kind, title, content, created_by, updated_by)
values (current_setting('t.personal')::uuid, 'doc', '내 일정(합성)',
        jsonb_build_array(jsonb_build_object('type','calendar','props',jsonb_build_object('data', current_setting('t.cal_events')))),
        auth.uid(), auth.uid())
returning set_config('t.page', id::text, true);
insert into public.page_versions (page_id, workspace_id, title, content, saved_by, source)
select id, workspace_id, title, content, auth.uid(), 'manual' from public.pages where id = current_setting('t.page')::uuid;
insert into public.pages (workspace_id, kind, title, content, created_by, updated_by)
values (current_setting('t.shared')::uuid, 'doc', '팀 일정(합성)',
        jsonb_build_array(jsonb_build_object('type','calendar','props',jsonb_build_object('data','{"tz":"Asia/Seoul","events":[{"id":"s1","title":"정기 회의(합성)","date":"2027-01-05","allDay":true,"status":"confirmed"}]}'))),
        auth.uid(), auth.uid())
returning set_config('t.shared_page', id::text, true);
select pg_temp.check(public.invite_member(current_setting('t.shared')::uuid, 'hana@example.test', 'viewer') = 'added', 'setup: 하나 = 공유 워크스페이스 뷰어');
reset role;

-- 지은 owns a different workspace; AI tokens for 지은 and 하나
select pg_temp.act_as('b0000000-0000-0000-0000-00000000000b');
select public.create_workspace('지은 팀(합성)', '🏠');
reset role;
insert into public.api_tokens (user_id, name, token_hash, token_prefix) values
  ('b0000000-0000-0000-0000-00000000000b', 'test', encode(extensions.digest('nwt_jieun_synthetic', 'sha256'), 'hex'), 'nwt_jieun'),
  ('c0000000-0000-0000-0000-00000000000c', 'test', encode(extensions.digest('nwt_hana_synthetic', 'sha256'), 'hex'), 'nwt_hana'),
  ('a0000000-0000-0000-0000-00000000000a', 'test', encode(extensions.digest('nwt_minsu_synthetic', 'sha256'), 'hex'), 'nwt_minsu');

-- ---------- owner ----------
select pg_temp.act_as('a0000000-0000-0000-0000-00000000000a');
select pg_temp.check((select count(*) from public.pages where id = current_setting('t.page')::uuid) = 1, '민수: 자기 개인 캘린더 페이지를 읽음');
with u as (update public.pages set content = content || '[]'::jsonb where id = current_setting('t.page')::uuid returning 1)
select pg_temp.check((select count(*) from u) = 1, '민수: 자기 캘린더를 수정할 수 있음');
reset role;

-- ---------- outsider (other workspace) ----------
select pg_temp.act_as('b0000000-0000-0000-0000-00000000000b');
select pg_temp.check((select count(*) from public.pages where workspace_id in (current_setting('t.personal')::uuid, current_setting('t.shared')::uuid)) = 0, '지은(다른 워크스페이스): 민수의 페이지가 안 보임');
select pg_temp.check((select count(*) from public.pages where content::text like '%합성)%' and title <> '') = 0, '지은: 일정 내용으로 검색해도 안 나옴');
select pg_temp.check((select count(*) from public.page_versions where page_id = current_setting('t.page')::uuid) = 0, '지은: 버전 스냅샷의 일정도 안 보임');
select pg_temp.check((select count(*) from public.workspaces where id = current_setting('t.personal')::uuid) = 0, '지은: 개인 워크스페이스 자체가 안 보임');
with u as (update public.pages set content = '[]' where id = current_setting('t.page')::uuid returning 1)
select pg_temp.check((select count(*) from u) = 0, '지은: 민수의 캘린더를 수정할 수 없음');
do $$ begin
  insert into public.pages (workspace_id, kind, title, created_by, updated_by)
  values (current_setting('t.personal')::uuid, 'doc', '침입', auth.uid(), auth.uid());
  raise exception 'FAIL: 지은이 민수 워크스페이스에 페이지를 만듦';
exception when insufficient_privilege then raise notice 'ok  지은: 민수 워크스페이스에 페이지를 만들 수 없음';
end $$;
reset role;

-- ---------- anonymous (not signed in) ----------
select pg_temp.act_as(null);
do $$ declare n int; begin
  begin select count(*) into n from public.pages; exception when insufficient_privilege then n := 0; end;
  perform pg_temp.check(n = 0, '외부인(로그인 안 함): 페이지가 하나도 안 보임');
  begin select count(*) into n from public.page_versions; exception when insufficient_privilege then n := 0; end;
  perform pg_temp.check(n = 0, '외부인: 버전 스냅샷도 안 보임');
end $$;
reset role;

-- ---------- viewer of the shared workspace ----------
select pg_temp.act_as('c0000000-0000-0000-0000-00000000000c');
select pg_temp.check((select count(*) from public.pages where id = current_setting('t.shared_page')::uuid) = 1, '하나(뷰어): 공유 워크스페이스 캘린더는 읽음');
with u as (update public.pages set content = '[]' where id = current_setting('t.shared_page')::uuid returning 1)
select pg_temp.check((select count(*) from u) = 0, '하나(뷰어): 공유 캘린더를 수정할 수 없음');
select pg_temp.check((select count(*) from public.pages where id = current_setting('t.page')::uuid) = 0, '하나: 민수의 개인 캘린더는 안 보임');
reset role;

-- ---------- AI tools (MCP functions, called with the anon key + personal token) ----------
select pg_temp.act_as(null);
do $$ begin
  perform public.mcp_get_page('nwt_jieun_synthetic', current_setting('t.page')::uuid);
  raise exception 'FAIL: 지은 토큰으로 민수 페이지를 읽음';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
  raise notice 'ok  MCP: 지은 토큰으로 민수 캘린더를 읽을 수 없음 (%)', sqlerrm;
end $$;
select pg_temp.check(coalesce((select public.mcp_search('nwt_jieun_synthetic', '치과', null)::text), '') not like '%치과%', 'MCP: 지은 토큰 검색에 민수 일정이 안 나옴');
do $$ begin
  perform public.mcp_save_page('nwt_hana_synthetic', current_setting('t.shared_page')::uuid, null, null, '[]'::jsonb, null, null);
  raise exception 'FAIL: 뷰어 토큰으로 캘린더를 덮어씀';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
  raise notice 'ok  MCP: 뷰어 토큰으로 캘린더를 수정할 수 없음 (%)', sqlerrm;
end $$;
do $$ begin
  perform public.mcp_get_page('nwt_not_a_token', current_setting('t.page')::uuid);
  raise exception 'FAIL: 가짜 토큰으로 읽음';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
  raise notice 'ok  MCP: 잘못된 토큰은 거부 (%)', sqlerrm;
end $$;
select pg_temp.check(public.mcp_get_page('nwt_minsu_synthetic', current_setting('t.page')::uuid)::text like '%치과 예약(합성)%', 'MCP: 민수 자신의 토큰으로는 자기 일정을 읽음');
reset role;

do $$ begin raise notice 'ALL CALENDAR ACCESS CHECKS PASSED'; end $$;
rollback;
