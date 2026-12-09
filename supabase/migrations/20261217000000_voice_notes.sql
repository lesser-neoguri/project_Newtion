-- Private voice notes for the "음성" block.
--
-- * Objects live under "<owner user id>/<random>.<ext>" in a PRIVATE bucket. Only that user can
--   upload, read (signed URL) or delete them: not other members, not the workspace owner, not
--   anyone viewing a page the block sits on. Others see a locked placeholder.
-- * Audio types only, 25MB.
-- * Additive only: one bucket row and three policies.
--
-- Rollback (by hand): supabase/rollback/voice_notes_down.sql

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('voice', 'voice', false, 26214400,
        array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/wav', 'audio/x-wav', 'audio/x-m4a'])
on conflict (id) do nothing;

create policy "voice: owner read" on storage.objects
  for select to authenticated
  using (bucket_id = 'voice' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "voice: owner upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'voice' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "voice: owner delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'voice' and (storage.foldername(name))[1] = (select auth.uid())::text);
