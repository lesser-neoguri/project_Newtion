-- Rollback for the shared progress board migrations (*_progress_log.sql, *_progress_assignee_guard.sql).
-- NOT a migration: run by hand only after a decision to roll back. Run the app rollback first
-- (redeploy the previous main) so nothing writes to row_progress any more.
--
-- Step 1 (non-destructive): remove only the server-side assignee check.
drop trigger if exists pages_progress_assignee_guard on public.pages;
drop function if exists public.progress_assignee_guard();

-- Step 2 (DESTROYS the progress history; only with explicit approval):
-- drop trigger if exists pages_log_row_progress on public.pages;
-- drop function if exists public.log_row_progress();
-- alter publication supabase_realtime drop table public.row_progress;
-- drop table if exists public.row_progress;
-- Boards created from the template keep working as plain databases (db_schema.progressLog is ignored).
