-- Rollback for ..._voice_notes (run by hand, only after a decision).
-- Step 1 (non-destructive): stop all access. Recordings stay in place.
drop policy if exists "voice: owner read" on storage.objects;
drop policy if exists "voice: owner upload" on storage.objects;
drop policy if exists "voice: owner delete" on storage.objects;
-- Step 2 (DESTRUCTIVE, deletes recordings): only with explicit approval, via the Storage API.
