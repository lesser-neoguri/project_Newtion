-- Progress board log: allow/deny + append-only + capture paths + member-only assignee (migrations *_progress_log.sql, *_progress_assignee_guard.sql).
-- LOCAL stack + synthetic fixture only; everything is rolled back.
--   docker exec -i supabase_db_<stack> psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/progress_log_access.sql
\set ON_ERROR_STOP 1
begin;

create temp table t as select
  (select id from auth.users where email='minsu@example.test')    as minsu,
  (select id from auth.users where email='viewer@example.test')   as viewer,
  (select id from auth.users where email='dot@example.test')      as dot,
  (select id from auth.users where email='outsider@example.test') as outsider,
  (select id from public.workspaces where name='Dot 공유(합성)')   as shared,
  (select id from public.workspaces where name='개인 노트(합성)')  as notes;
alter table t add column board uuid, add column card uuid, add column plain_db uuid, add column plain_row uuid,
  add column notes_board uuid, add column notes_card uuid;
create temp table results(check_name text, expected text, got text);
grant all on t, results to authenticated, anon;

create function pg_temp.as_user(u uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true),
         set_config('role', 'authenticated', true);
$$;
create function pg_temp.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return 'denied:' || sqlstate; end $$;
create function pg_temp.n(q text) returns text language plpgsql as $$
declare c int; begin execute 'select count(*) from (' || q || ') x' into c; return c::text; end $$;
create function pg_temp.affected(q text) returns text language plpgsql as $$
declare c int; begin execute q; get diagnostics c = row_count; return c::text; end $$;

-- ---------- fixture (as the users themselves, through RLS) ----------
create temp table sch as select
 '{"progressLog":true,"properties":[{"id":"status","name":"상태","type":"status","options":[{"id":"todo","name":"할 일","color":"gray"},{"id":"doing","name":"진행 중","color":"blue"},{"id":"done","name":"완료","color":"green"}]},{"id":"assignee","name":"담당","type":"person"},{"id":"due","name":"기한","type":"date"},{"id":"memo","name":"메모","type":"text"}],"views":[{"id":"b","name":"보드","type":"board","groupBy":"status"}]}'::jsonb as progress,
 '{"properties":[{"id":"status","name":"상태","type":"status","options":[{"id":"todo","name":"할 일","color":"gray"}]}],"views":[]}'::jsonb as plain;
grant select on sch to authenticated;

select pg_temp.as_user(dot) from t;
insert into public.pages (workspace_id, kind, title, db_schema, created_by) select shared, 'database', '합성 진행 보드', (select progress from sch), dot from t;
update t set board = (select id from public.pages where title = '합성 진행 보드');
insert into public.pages (workspace_id, kind, parent_id, title, properties, created_by)
  select shared, 'row', board, '합성 카드: 자료 정리', '{"status":"todo"}', dot from t;
update t set card = (select id from public.pages where title = '합성 카드: 자료 정리');
insert into public.pages (workspace_id, kind, title, db_schema, created_by) select shared, 'database', '합성 기존 DB', (select plain from sch), dot from t;
update t set plain_db = (select id from public.pages where title = '합성 기존 DB');
insert into public.pages (workspace_id, kind, parent_id, title, properties, created_by)
  select shared, 'row', plain_db, '합성 기존 행', '{"status":"todo"}', dot from t;
update t set plain_row = (select id from public.pages where title = '합성 기존 행');
reset role;

select pg_temp.as_user(minsu) from t;
insert into public.pages (workspace_id, kind, title, db_schema, created_by) select notes, 'database', '합성 노트 보드', (select progress from sch), minsu from t;
update t set notes_board = (select id from public.pages where title = '합성 노트 보드');
insert into public.pages (workspace_id, kind, parent_id, title, properties, created_by)
  select notes, 'row', notes_board, '합성 노트 카드', '{}', minsu from t;
update t set notes_card = (select id from public.pages where title = '합성 노트 카드');
reset role;

-- ---------- capture ----------
insert into results select '카드 생성 기록', '1', pg_temp.n(format('select 1 from public.row_progress where row_id = %L and kind = ''created''', card)) from t;

select pg_temp.as_user(minsu) from t;   -- editor in Dot's workspace moves the card (board drag path)
select public.set_row_property(card, 'status', '"doing"') from t;
select public.set_row_property(card, 'assignee', to_jsonb(minsu::text)) from t;
select public.set_row_property(card, 'due', '"2026-12-12"') from t;
select public.set_row_property(card, 'memo', '"자유 메모"') from t;   -- text: not logged
reset role;
insert into results select '상태·담당·기한 변경 3건 기록 (텍스트 속성 제외)', 'assignee,due,status',
  (select string_agg(prop_id, ',' order by prop_id) from public.row_progress, t where row_id = card and kind = 'change');
insert into results select '변경 기록의 작성자 = 실제로 바꾼 사람(민수), 이전/이후 값', 'minsu|"todo"|"doing"',
  (select case when author_id = minsu then 'minsu' else coalesce(author_id::text, 'null') end || '|' || from_value::text || '|' || to_value::text
     from public.row_progress, t where row_id = card and prop_id = 'status');
insert into results select '카드 현재 상태와 기록은 분리 (카드 properties에 기록 없음)', 'doing',
  (select properties ->> 'status' from public.pages, t where id = card);

-- MCP path (e.g. an agent named Dot using Dot's token): auth.uid() is null inside the RPC
select pg_temp.as_user(dot) from t;
create temp table tok as select public.create_api_token('합성 MCP') as v;
reset role;
grant select on tok to anon;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select public.mcp_set_row_properties((select v from tok), card, '{"status":"done"}') from t;
reset role;
insert into results select 'MCP로 바꾼 상태도 기록, 작성자 Dot·경로 mcp', 'dot|mcp|"done"',
  (select case when author_id = dot then 'dot' else coalesce(author_id::text, 'null') end || '|' || actor_kind || '|' || to_value::text
     from public.row_progress, t where row_id = card and prop_id = 'status' and to_value = '"done"');

-- existing (non-opted-in) database: nothing logged, behaviour unchanged
select pg_temp.as_user(dot) from t;
select public.set_row_property(plain_row, 'status', '"todo"') from t;
reset role;
insert into results select '기존 DB(진행 기록 미사용)는 기록 0건', '0',
  pg_temp.n(format('select 1 from public.row_progress where row_id = %L', (select plain_row from t)));

-- ---------- notes: who may add ----------
select pg_temp.as_user(dot) from t;
insert into results select '소유자(Dot) 메모 추가', 'ok',
  pg_temp.try(format('insert into public.row_progress (workspace_id,row_id,kind,body) values (%L,%L,''note'',''합성: 초안 공유'')', (select shared from t), (select card from t)));
reset role;
select pg_temp.as_user(minsu) from t;
insert into results select '편집자(민수) 메모 추가', 'ok',
  pg_temp.try(format('insert into public.row_progress (workspace_id,row_id,kind,body) values (%L,%L,''note'',''합성: 검토 완료'')', (select shared from t), (select card from t)));
insert into results select '편집자: 기록 조회', '7', pg_temp.n(format('select 1 from public.row_progress where row_id = %L', (select card from t)));
insert into results select '변경 기록 위조(kind=change) 거부', 'denied:42501',
  pg_temp.try(format('insert into public.row_progress (workspace_id,row_id,kind,body) values (%L,%L,''change'',''x'')', (select shared from t), (select card from t)));
insert into results select '작성자 위조 거부', 'denied:42501',
  pg_temp.try(format('insert into public.row_progress (workspace_id,row_id,kind,body,author_id) values (%L,%L,''note'',''x'',%L)', (select shared from t), (select card from t), (select dot from t)));
insert into results select '시각 위조 거부', 'denied:42501',
  pg_temp.try(format('insert into public.row_progress (workspace_id,row_id,kind,body,created_at) values (%L,%L,''note'',''x'',''2020-01-01'')', (select shared from t), (select card from t)));
insert into results select '다른 워크스페이스 id로 끼워 넣기 거부', 'denied:42501',
  pg_temp.try(format('insert into public.row_progress (workspace_id,row_id,kind,body) values (%L,%L,''note'',''x'')', (select notes from t), (select card from t)));
insert into results select '기존 DB 행에는 메모 불가', 'denied:42501',
  pg_temp.try(format('insert into public.row_progress (workspace_id,row_id,kind,body) values (%L,%L,''note'',''x'')', (select shared from t), (select plain_row from t)));
insert into results select '빈 메모 거부', 'denied:23514',
  pg_temp.try(format('insert into public.row_progress (workspace_id,row_id,kind,body) values (%L,%L,''note'',''  '')', (select shared from t), (select card from t)));
-- append-only, even for your own note
insert into results select '내 메모 수정 불가', 'denied:42501', pg_temp.try('update public.row_progress set body = ''수정'' where body = ''합성: 검토 완료''');
insert into results select '내 메모 삭제 불가', 'denied:42501', pg_temp.try('delete from public.row_progress where body = ''합성: 검토 완료''');
reset role;
select pg_temp.as_user(dot) from t;
insert into results select '워크스페이스 소유자도 기록 삭제 불가', 'denied:42501', pg_temp.try('delete from public.row_progress');
reset role;

-- ---------- readers / outsiders ----------
select pg_temp.as_user(viewer) from t;
insert into results select 'viewer: 자기 워크스페이스 보드 기록 조회', '1',
  pg_temp.n(format('select 1 from public.row_progress where row_id = %L', (select notes_card from t)));
insert into results select 'viewer: 메모 추가 불가', 'denied:42501',
  pg_temp.try(format('insert into public.row_progress (workspace_id,row_id,kind,body) values (%L,%L,''note'',''x'')', (select notes from t), (select notes_card from t)));
insert into results select 'viewer: 소속 아닌 워크스페이스 기록 0', '0',
  pg_temp.n(format('select 1 from public.row_progress where row_id = %L', (select card from t)));
reset role;
select pg_temp.as_user(outsider) from t;
insert into results select '외부인: 기록 0', '0', pg_temp.n('select 1 from public.row_progress');
insert into results select '외부인: 메모 추가 불가', 'denied:42501',
  pg_temp.try(format('insert into public.row_progress (workspace_id,row_id,kind,body) values (%L,%L,''note'',''x'')', (select shared from t), (select card from t)));
insert into results select '외부인: 카드 상태 변경 0행 (기존 권한 유지)', '0',
  pg_temp.affected(format('update public.pages set properties = properties || ''{"status":"todo"}'' where id = %L', (select card from t)));
reset role;
set local role anon;
insert into results select 'anon: 기록 조회 거부', 'denied:42501', pg_temp.try('select 1 from public.row_progress');
reset role;

-- ---------- assignee must be a workspace member (server-side, 20261212100000_progress_assignee_guard) ----------
select pg_temp.as_user(minsu) from t;
insert into results select '담당자: 외부인 지정 거부', 'denied:23514',
  pg_temp.try(format('select public.set_row_property(%L, ''assignee'', to_jsonb(%L::text))', (select card from t), (select outsider from t)));
insert into results select '담당자: 직접 UPDATE로 외부인 지정도 거부', 'denied:23514',
  pg_temp.try(format('update public.pages set properties = properties || jsonb_build_object(''assignee'', %L::text) where id = %L', (select outsider from t), (select card from t)));
insert into results select '담당자: uuid 아닌 값 거부', 'denied:23514',
  pg_temp.try(format('select public.set_row_property(%L, ''assignee'', ''"아무개"'')', (select card from t)));
insert into results select '담당자: 멤버(Dot) 지정 허용', 'ok',
  pg_temp.try(format('select public.set_row_property(%L, ''assignee'', to_jsonb(%L::text))', (select card from t), (select dot from t)));
insert into results select '담당자: 비우기 허용', 'ok',
  pg_temp.try(format('select public.set_row_property(%L, ''assignee'', ''null'')', (select card from t)));
insert into results select '담당자: 외부인 담당으로 새 카드 생성 거부', 'denied:23514',
  pg_temp.try(format('insert into public.pages (workspace_id, kind, parent_id, title, properties, created_by) values (%L, ''row'', %L, ''합성 카드: 위조'', jsonb_build_object(''assignee'', %L::text), %L)',
    (select shared from t), (select board from t), (select outsider from t), (select minsu from t)));
reset role;
insert into results select 'MCP: 외부인 담당 지정 거부', 'denied:23514',
  pg_temp.try(format('select public.mcp_set_row_properties(%L, %L, jsonb_build_object(''assignee'', %L::text))', (select v from tok), (select card from t), (select outsider from t)));
-- a card that already holds a non-member (e.g. someone who left) stays editable for other fields
set local session_replication_role = replica;
update public.pages set properties = properties || jsonb_build_object('assignee', (select outsider from t)::text) where id = (select card from t);
set local session_replication_role = origin;
select pg_temp.as_user(minsu) from t;
insert into results select '담당자: 기존 값이 비멤버여도 다른 속성 수정 허용', 'ok',
  pg_temp.try(format('select public.set_row_property(%L, ''status'', ''"todo"'')', (select card from t)));
reset role;
-- databases without the progress log are untouched
select pg_temp.as_user(dot) from t;
insert into results select '기존 DB: 사람 속성 검사 없음(동작 그대로)', 'ok',
  pg_temp.try(format('update public.pages set properties = properties || jsonb_build_object(''who'', %L::text) where id = %L', (select outsider from t), (select plain_row from t)));
reset role;

select check_name, expected, got, case when expected = got then 'ok' else 'FAIL' end as result from results;
do $$ begin
  if exists (select 1 from results where expected is distinct from got) then
    raise exception 'progress log regression: % failing', (select count(*) from results where expected is distinct from got);
  end if;
end $$;
rollback;
