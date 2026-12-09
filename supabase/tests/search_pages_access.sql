-- Basic search: scope + no leaks (migration 20261209082338_search_pages.sql).
-- LOCAL stack + synthetic fixture only; everything is rolled back.
--   docker exec -i supabase_db_<stack> psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/search_pages_access.sql
\set ON_ERROR_STOP 1
begin;

create temp table t as select
  (select id from auth.users where email='minsu@example.test')    as minsu,
  (select id from auth.users where email='viewer@example.test')   as viewer,
  (select id from auth.users where email='dot@example.test')      as dot,
  (select id from auth.users where email='outsider@example.test') as outsider,
  (select id from public.workspaces where name='Dot 공유(합성)')   as shared,
  (select id from public.workspaces where name='개인 노트(합성)')  as notes;
alter table t add column parent uuid, add column child uuid, add column grandchild uuid, add column sibling uuid,
  add column outsider_ws uuid, add column outsider_page uuid;
create temp table results(check_name text, expected text, got text);
grant all on t, results to authenticated, anon;

create function pg_temp.as_user(u uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true),
         set_config('role', 'authenticated', true);
$$;
create function pg_temp.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return 'denied:' || sqlstate; end $$;
create function pg_temp.titles(q text) returns text language plpgsql as $$
declare r text; begin execute 'select coalesce(string_agg(title, '','' order by title), '''') from (' || q || ') x' into r; return r; end $$;

-- ---------- fixture ----------
create function pg_temp.body(s text) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type', 'paragraph', 'props', '{}'::jsonb,
    'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', s, 'styles', '{}'::jsonb)), 'children', '[]'::jsonb));
$$;
select pg_temp.as_user(minsu) from t;
insert into public.pages (workspace_id, kind, title, content, created_by) select notes, 'doc', '합성검색 부모', pg_temp.body('부모 본문'), minsu from t;
update t set parent = (select id from public.pages where title = '합성검색 부모');
insert into public.pages (workspace_id, kind, parent_id, title, content, created_by)
  select notes, 'doc', parent, '합성검색 자식', pg_temp.body('회의록에 사과나무_77 이야기가 있음'), minsu from t;
update t set child = (select id from public.pages where title = '합성검색 자식');
insert into public.pages (workspace_id, kind, parent_id, title, content, created_by)
  select notes, 'doc', child, '합성검색 손자', pg_temp.body('깊은 곳의 사과나무_77'), minsu from t;
update t set grandchild = (select id from public.pages where title = '합성검색 손자');
insert into public.pages (workspace_id, kind, title, content, created_by) select notes, 'doc', '합성검색 형제 사과나무_77', '[]', minsu from t;
update t set sibling = (select id from public.pages where title = '합성검색 형제 사과나무_77');
insert into public.pages (workspace_id, kind, title, content, created_by, archived_at)
  select notes, 'doc', '합성검색 휴지통', pg_temp.body('사과나무_77 삭제됨'), minsu, now() from t;
reset role;
select pg_temp.as_user(dot) from t;
insert into public.pages (workspace_id, kind, title, content, created_by) select shared, 'doc', '합성검색 공유', pg_temp.body('공유 사과나무_77'), dot from t;
reset role;
-- the outsider's own private workspace holds the same word
insert into public.workspaces (name, created_by) select '합성 외부인 공간', outsider from t;
update t set outsider_ws = (select id from public.workspaces where name = '합성 외부인 공간');
insert into public.workspace_members (workspace_id, user_id, role) select outsider_ws, outsider, 'owner' from t on conflict do nothing;
select pg_temp.as_user(outsider) from t;
insert into public.pages (workspace_id, kind, title, content, created_by) select outsider_ws, 'doc', '합성검색 외부인 비밀', pg_temp.body('비밀 사과나무_77'), outsider from t;
reset role;
update t set outsider_page = (select id from public.pages where title = '합성검색 외부인 비밀');

-- ---------- minsu ----------
select pg_temp.as_user(minsu) from t;
insert into results select '민수: 개인 노트 검색 (제목+본문, 휴지통 제외)', '합성검색 손자,합성검색 자식,합성검색 형제 사과나무_77',
  pg_temp.titles(format('select title from public.search_pages(''사과나무_77'', %L)', (select notes from t)));
insert into results select '민수: 전체 워크스페이스 = 소속된 곳만 (외부인 공간 제외)', '합성검색 공유,합성검색 손자,합성검색 자식,합성검색 형제 사과나무_77',
  pg_temp.titles('select title from public.search_pages(''사과나무_77'')');
insert into results select '민수: 하위 페이지 한정 (부모 아래만, 형제 제외)', '합성검색 손자,합성검색 자식',
  pg_temp.titles(format('select title from public.search_pages(''사과나무_77'', null, %L)', (select parent from t)));
insert into results select '제목 일치가 먼저', 'title',
  (select match from public.search_pages('사과나무_77') limit 1);
insert into results select '본문 일치 미리보기 = 그 문단 텍스트', '회의록에 사과나무_77 이야기가 있음',
  (select snippet from public.search_pages('사과나무_77') where title = '합성검색 자식');
insert into results select 'JSON 키(type/paragraph)는 일치하지 않음', '',
  pg_temp.titles(format('select title from public.search_pages(''paragraph'', %L)', (select notes from t)));
insert into results select '와일드카드 문자 이스케이프 (%%)', '',
  pg_temp.titles(format('select title from public.search_pages(''%%'', %L)', (select notes from t)));
insert into results select '빈 검색어는 결과 없음', '', pg_temp.titles('select title from public.search_pages(''   '')');
insert into results select '다른 사람 워크스페이스를 지정해도 0', '',
  pg_temp.titles(format('select title from public.search_pages(''사과나무_77'', %L)', (select outsider_ws from t)));
insert into results select '다른 사람 페이지를 루트로 지정해도 0', '',
  pg_temp.titles(format('select title from public.search_pages(''사과나무_77'', null, %L)', (select outsider_page from t)));
reset role;

-- ---------- viewer / outsider / anon ----------
select pg_temp.as_user(viewer) from t;
insert into results select 'viewer: 소속 워크스페이스(개인 노트)만', '합성검색 손자,합성검색 자식,합성검색 형제 사과나무_77',
  pg_temp.titles('select title from public.search_pages(''사과나무_77'')');
reset role;
select pg_temp.as_user(outsider) from t;
insert into results select '외부인: 자기 공간만 (민수·Dot 문서 0)', '합성검색 외부인 비밀',
  pg_temp.titles('select title from public.search_pages(''사과나무_77'')');
insert into results select '외부인: 민수 페이지 루트 지정 0', '',
  pg_temp.titles(format('select title from public.search_pages(''사과나무_77'', null, %L)', (select parent from t)));
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
insert into results select 'anon: 호출 거부', 'denied:42501', pg_temp.try('select * from public.search_pages(''사과나무_77'')');
reset role;

select check_name, expected, got, case when expected = got then 'ok' else 'FAIL' end as result from results;
do $$ begin
  if exists (select 1 from results where expected is distinct from got) then
    raise exception 'search regression: % failing', (select count(*) from results where expected is distinct from got);
  end if;
end $$;
rollback;
