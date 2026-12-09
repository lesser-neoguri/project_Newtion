-- Opt-in workspace tools (game-dev tools first). Additive only: one new column with a constant default.
-- No backfill: every workspace starts with all tools off; an owner turns them on in 설정 → 추가 도구.
-- Who can change it: the existing "workspaces: owners update" RLS policy (owners only). Members can read it.
-- Rollback (only if needed; the app treats a missing column as "all off"):
--   alter table public.workspaces drop column if exists features;
alter table public.workspaces add column if not exists features jsonb not null default '{}'::jsonb;
