-- Rollback for *_ai_usage.sql. NOT a migration: run by hand only after a decision to roll back,
-- after redeploying an app version that no longer calls record_ai_usage.
-- Step 1 (non-destructive): stop recording and hide the summaries.
drop function if exists public.ai_usage_admin_summary(integer);
drop function if exists public.my_ai_usage(integer);
drop function if exists public.record_ai_usage(text, text, integer, integer, integer, integer, uuid);
-- Step 2 (DESTROYS usage history; only with explicit approval):
-- drop function if exists public.ai_row_cost(public.ai_usage);
-- drop function if exists public.is_app_admin();
-- drop table if exists public.app_admins;
-- drop table if exists public.ai_usage;
-- drop table if exists public.ai_rates;
