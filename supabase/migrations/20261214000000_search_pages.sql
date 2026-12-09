-- Basic (non-AI) search over page titles and body text.
--
-- * Scope: one workspace (p_workspace), every workspace the caller belongs to (p_workspace null),
--   or one page and everything under it (p_root).
-- * Access: SECURITY INVOKER, so the pages RLS applies, plus an explicit membership join, so a
--   result can only come from a workspace the caller is a member of. anon cannot call it.
-- * Body text is read from the saved BlockNote JSON (every "text" value), not from the raw JSON, so
--   keys and ids never match.
-- * Additive only: one function. Nothing is stored; no table, index or data changes.
--
-- Rollback (by hand): drop function if exists public.search_pages(text, uuid, uuid, int);

create or replace function public.search_pages(
  p_query text, p_workspace uuid default null, p_root uuid default null, p_limit int default 30)
returns table (
  id uuid, workspace_id uuid, workspace_name text, parent_id uuid, kind text, title text, icon text,
  updated_at timestamptz, match text, snippet text)
language sql
stable
security invoker
set search_path = ''
as $$
  with recursive
  term as (
    select '%' || replace(replace(replace(btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pat
    where char_length(btrim(coalesce(p_query, ''))) between 1 and 100
  ),
  scope as (
    select r.id from public.pages r where p_root is not null and r.id = p_root
    union
    select c.id from public.pages c join scope s on c.parent_id = s.id
  )
  select p.id, p.workspace_id, w.name, p.parent_id, p.kind::text, p.title, p.icon, p.updated_at,
         case when p.title ilike t.pat then 'title' else 'content' end,
         left(hit.txt, 300)
    from term t
    join public.pages p on p.archived_at is null
    join public.workspace_members m on m.workspace_id = p.workspace_id and m.user_id = (select auth.uid())
    join public.workspaces w on w.id = p.workspace_id
    left join lateral (
      select j #>> '{}' as txt
        from jsonb_path_query(p.content, 'strict $.**.text') j
       where jsonb_typeof(j) = 'string' and (j #>> '{}') ilike t.pat
       limit 1
    ) hit on true
   where (p_workspace is null or p.workspace_id = p_workspace)
     and (p_root is null or p.id in (select s.id from scope s))
     and (p.title ilike t.pat or hit.txt is not null)
   order by (p.title ilike t.pat) desc, p.updated_at desc
   limit least(greatest(coalesce(p_limit, 30), 1), 50);
$$;

revoke all on function public.search_pages(text, uuid, uuid, int) from public, anon;
grant execute on function public.search_pages(text, uuid, uuid, int) to authenticated;
