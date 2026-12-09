-- PDF files for the "PDF" block: a PRIVATE bucket, unlike the public "uploads" bucket.
--
-- * Objects live under "<workspace_id>/<random>.pdf". There is no public URL: the app asks for a
--   short-lived signed URL, which Storage only issues to someone the SELECT policy lets read the
--   object, i.e. a member of that workspace (the same people who can open its pages).
-- * Editors of the workspace upload and delete; viewers can only read; others get nothing.
-- * Additive only: one bucket row and three policies. Existing buckets and files are untouched.
--
-- Rollback (by hand): supabase/rollback/pdf_files_down.sql

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('docs', 'docs', false, 52428800, array['application/pdf'])
on conflict (id) do nothing;

-- Paths must start with a workspace uuid; anything else is refused instead of erroring on the cast.
create or replace function public.docs_workspace(p_name text)
returns uuid language sql immutable set search_path = '' as $$
  select case when (storage.foldername(p_name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then ((storage.foldername(p_name))[1])::uuid end;
$$;
revoke all on function public.docs_workspace(text) from public, anon;
grant execute on function public.docs_workspace(text) to authenticated;

create policy "docs: members read" on storage.objects
  for select to authenticated
  using (bucket_id = 'docs' and public.is_member(public.docs_workspace(name)));

create policy "docs: editors upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'docs' and public.can_edit(public.docs_workspace(name)) and lower(name) like '%.pdf');

create policy "docs: editors delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'docs' and public.can_edit(public.docs_workspace(name)));
