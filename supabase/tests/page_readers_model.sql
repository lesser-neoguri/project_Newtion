-- Read-only guard for the AI-answer insertion rule (src/lib/ai-answer.ts, /api/answer-scope):
-- "a page's readers are exactly its workspace's members; pending invites are visible to owners only".
-- If any of these fail, the reader check must be revisited before answers may be inserted again.
-- Safe on production: SELECTs only.
do $$
declare n int; q text;
begin
  select count(*), max(qual) into n, q from pg_policies
   where schemaname = 'public' and tablename = 'pages' and cmd in ('SELECT', 'ALL');
  if n <> 1 or q <> 'is_member(workspace_id)' then raise exception 'pages read policy changed: % policies, %', n, q; end if;
  if exists (select 1 from information_schema.role_table_grants
              where table_schema = 'public' and table_name = 'pages' and grantee = 'anon' and privilege_type = 'SELECT')
     and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'pages' and 'anon' = any (roles))
  then raise exception 'pages readable anonymously'; end if;
  select count(*), max(qual) into n, q from pg_policies
   where schemaname = 'public' and tablename = 'workspace_invites' and cmd in ('SELECT', 'ALL');
  if n <> 1 or q <> 'is_owner(workspace_id)' then raise exception 'invite read policy changed: % policies, %', n, q; end if;
  raise notice 'page readers model: ok';
end $$;
