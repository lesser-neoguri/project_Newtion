-- Manual rollback for 20261208100000_workspace_order.sql. Drops only what it added
-- (users' saved orders are lost; the app falls back to localStorage / created_at order).
drop function if exists public.set_workspace_order(uuid[]);
drop table if exists public.user_workspace_prefs;
