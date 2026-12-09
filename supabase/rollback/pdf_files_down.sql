-- Rollback for 2026...pdf_files (run by hand, only after a decision).
-- Step 1 (non-destructive): stop all access. Files stay in place.
drop policy if exists "docs: members read" on storage.objects;
drop policy if exists "docs: editors upload" on storage.objects;
drop policy if exists "docs: editors delete" on storage.objects;
drop function if exists public.docs_workspace(text);
-- Step 2 (DESTRUCTIVE, deletes uploaded PDFs): only with explicit approval.
-- delete from storage.objects where bucket_id = 'docs';
-- delete from storage.buckets where id = 'docs';
