-- Berkut — stop the public API from calling internal database functions.
-- Idempotent (safe to re-run). No app deploy needed. Touches only Berkut's
-- own functions, nothing of the other app that shares this project.
--
-- Supabase's security advisor flagged:
-- 1. reset_weekly_xp() is SECURITY DEFINER and executable by `anon`, so
--    anyone could POST /rest/v1/rpc/reset_weekly_xp and zero every user's
--    weekly XP without signing in. Nothing in the app calls it; it is meant
--    for a scheduled job, which runs as postgres or service_role.
-- 2. handle_new_user() and bump_exercise_report_count() are trigger
--    functions. Triggers fire no matter who may EXECUTE them, so nobody needs
--    to call them over the API.
-- 3. Three functions had no fixed search_path, so a caller who could create
--    objects earlier in their search_path could swap what they resolve to.
--
-- is_admin() and is_super_admin() stay executable: the RLS policies call
-- them for every role, and they only report on the caller.

alter function public.set_updated_at() set search_path = public;
alter function public.reset_weekly_xp() set search_path = public;
alter function public.bump_exercise_report_count() set search_path = public;

revoke execute on function public.reset_weekly_xp() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.bump_exercise_report_count() from public, anon, authenticated;
grant execute on function public.reset_weekly_xp() to service_role;

-- Check (all three should show no anon/authenticated and no "=X" entry):
--   select proname, proacl from pg_proc
--   where proname in ('reset_weekly_xp','handle_new_user','bump_exercise_report_count');
