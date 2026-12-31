-- Row-level security tests for Berkut's tables. Runs in CI on a throwaway
-- Postgres after schema.sql and every migration (see supabase/tests/run.sh).
-- Each check raises an exception on failure, so psql -v ON_ERROR_STOP=1
-- stops at the first broken rule.
--
-- Callers are simulated the way PostgREST does it: SET ROLE to anon /
-- authenticated, with the JWT subject in request.jwt.claim.sub.

\set ON_ERROR_STOP 1

create schema if not exists rls_test;
grant usage on schema rls_test to anon, authenticated, service_role;

create or replace function rls_test.ok(cond boolean, what text) returns void
language plpgsql as $$
begin
  if cond is not true then
    raise exception 'RLS test failed: %', what;
  end if;
  raise notice 'ok: %', what;
end $$;

-- Runs sql as the current role and reports whether it was refused.
create or replace function rls_test.refused(sql text) returns boolean
language plpgsql as $$
begin
  execute sql;
  return false;
exception when insufficient_privilege or check_violation or with_check_option_violation then
  return true;
when others then
  if sqlerrm like '%row-level security%' or sqlerrm like '%permission denied%' then
    return true;
  end if;
  raise;
end $$;

-- Rows affected by sql (0 when RLS hides the target rows).
create or replace function rls_test.affected(sql text) returns int
language plpgsql as $$
declare n int;
begin
  execute sql;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on all functions in schema rls_test to anon, authenticated, service_role;

-- ─── Fixtures (as postgres) ─────────────────────────────────────────────
begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'alice@example.test'),
  ('00000000-0000-0000-0000-00000000000b', 'bob@example.test'),
  ('00000000-0000-0000-0000-00000000000e', 'editor@example.test');
update public.user_profiles set role = 'content_editor'
  where user_id = '00000000-0000-0000-0000-00000000000e';
insert into public.user_xp_events (user_id, amount, reason)
  values ('00000000-0000-0000-0000-00000000000b', 10, 'lesson');

insert into public.languages (code, name_en, name_native, status)
  values ('zz', 'Test', 'Test', 'active') on conflict (code) do update set status = 'active';
insert into public.units (id, language_code, "order", title_native, title_en, status) values
  ('rt-live', 'zz', 9001, 'Live', 'Live unit', 'active'),
  ('rt-draft', 'zz', 9002, 'Draft', 'Draft unit', 'draft');
insert into public.lessons (id, unit_id, "order", title_native, title_en, status) values
  ('rt-live-l1', 'rt-live', 1, 'Live', 'Live lesson', 'active'),
  ('rt-live-l2', 'rt-live', 2, 'Archived', 'Archived lesson', 'archived');
insert into public.exercises (id, lesson_id, "order", type, prompt, status) values
  ('rt-e1', 'rt-live-l1', 1, 'MULTIPLE_CHOICE', '{}'::jsonb, 'active'),
  ('rt-e2', 'rt-live-l1', 2, 'MULTIPLE_CHOICE', '{}'::jsonb, 'draft');
insert into public.vocab (id, unit_id, native, english) values ('rt-v1', 'rt-live', 'сәлем', 'hello');
insert into public.exercise_reports (exercise_id, lesson_id, reporter_id, reason)
  values ('rt-e1', 'rt-live-l1', '00000000-0000-0000-0000-00000000000b', 'typo');
commit;

-- Every Berkut table must have RLS on.
select rls_test.ok(not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
), 'every public table has RLS enabled');

-- ─── Anonymous visitor ──────────────────────────────────────────────────
begin;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);

select rls_test.ok((select count(*) from public.user_profiles) = 0, 'anon sees no profiles');
select rls_test.ok((select count(*) from public.user_progress) = 0, 'anon sees no progress');
select rls_test.ok((select count(*) from public.user_xp_events) = 0, 'anon sees no xp events');
select rls_test.ok((select count(*) from public.exercise_reports) = 0, 'anon sees no reports');
select rls_test.ok((select count(*) from public.admin_audit_log) = 0, 'anon sees no audit log');
select rls_test.ok((select count(*) from public.lesson_revisions) = 0, 'anon sees no revisions');
select rls_test.ok((select count(*) from public.vocab) = 0, 'anon sees no vocab');
select rls_test.ok((select count(*) from public.units where id = 'rt-live') = 1, 'anon sees active units');
select rls_test.ok((select count(*) from public.units where id = 'rt-draft') = 0, 'anon cannot see draft units');
select rls_test.ok((select count(*) from public.lessons where id = 'rt-live-l2') = 0, 'anon cannot see archived lessons');
select rls_test.ok((select count(*) from public.exercises where id = 'rt-e2') = 0, 'anon cannot see draft exercises');
select rls_test.ok(rls_test.refused($$insert into public.units (id, language_code, "order", title_native, title_en) values ('rt-x', 'zz', 1, 'x', 'x')$$),
  'anon cannot add units');
select rls_test.ok(rls_test.affected($$update public.exercises set prompt = '{"x":1}' where id = 'rt-e1'$$) = 0,
  'anon cannot edit exercises');
select rls_test.ok(rls_test.refused($$insert into public.exercise_reports (exercise_id, reason) values ('rt-e1', 'typo')$$),
  'anon cannot file reports');
select rls_test.ok(rls_test.refused('select public.reset_weekly_xp()'), 'anon cannot call reset_weekly_xp');
select rls_test.ok(rls_test.refused('select public.bump_exercise_report_count()'), 'anon cannot call bump_exercise_report_count');
rollback;

-- ─── Signed-in learner (alice) ──────────────────────────────────────────
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);

select rls_test.ok((select count(*) from public.user_profiles) = 1, 'alice sees only her own profile');
select rls_test.ok((select count(*) from public.user_progress) = 1, 'alice sees only her own progress');
select rls_test.ok((select count(*) from public.user_xp_events) = 0, 'alice cannot see bob''s xp events');
select rls_test.ok((select count(*) from public.exercise_reports) = 0, 'alice cannot see bob''s reports');
select rls_test.ok((select count(*) from public.admin_audit_log) = 0, 'alice sees no audit log');
select rls_test.ok((select count(*) from public.units where id = 'rt-draft') = 0, 'alice cannot see draft units');
select rls_test.ok((select count(*) from public.vocab where id = 'rt-v1') = 1, 'alice can read vocab');

select rls_test.ok(rls_test.affected($$update public.user_profiles set display_name = 'Alice A' where user_id = '00000000-0000-0000-0000-00000000000a'$$) = 1,
  'alice can rename herself');
select rls_test.ok(rls_test.affected($$update public.user_profiles set display_name = 'Hacked' where user_id = '00000000-0000-0000-0000-00000000000b'$$) = 0,
  'alice cannot edit bob''s profile');
select rls_test.ok(rls_test.affected($$update public.user_progress set updated_at = now() where user_id = '00000000-0000-0000-0000-00000000000b'$$) = 0,
  'alice cannot edit bob''s progress');
select rls_test.ok(rls_test.refused($$update public.user_profiles set role = 'super_admin' where user_id = '00000000-0000-0000-0000-00000000000a'$$),
  'alice cannot make herself super_admin');
select rls_test.ok(rls_test.refused($$insert into public.user_progress (user_id) values ('00000000-0000-0000-0000-00000000000b')$$),
  'alice cannot create progress for bob');
select rls_test.ok(rls_test.refused($$insert into public.exercise_reports (exercise_id, reporter_id, reason) values ('rt-e1', '00000000-0000-0000-0000-00000000000b', 'typo')$$),
  'alice cannot file a report as bob');
select rls_test.ok(rls_test.affected($$insert into public.exercise_reports (exercise_id, reporter_id, reason) values ('rt-e1', '00000000-0000-0000-0000-00000000000a', 'typo')$$) = 1,
  'alice can file her own report');
-- The report trigger still runs for a caller who may not call it directly.
select rls_test.ok((select report_count from public.exercises where id = 'rt-e1') = 2,
  'report trigger bumps exercises.report_count');
select rls_test.ok(rls_test.affected($$delete from public.exercise_reports$$) = 0, 'alice cannot delete reports');
select rls_test.ok(rls_test.refused($$insert into public.lessons (id, unit_id, "order", title_native, title_en) values ('rt-x', 'rt-live', 3, 'x', 'x')$$),
  'alice cannot add lessons');
select rls_test.ok(rls_test.refused($$insert into public.admin_audit_log (action) values ('x')$$),
  'alice cannot write the audit log');
select rls_test.ok(rls_test.refused('select public.reset_weekly_xp()'), 'alice cannot call reset_weekly_xp');
rollback;

-- ─── Content editor ─────────────────────────────────────────────────────
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000e', true);

select rls_test.ok((select count(*) from public.units where id = 'rt-draft') = 1, 'editor sees draft units');
select rls_test.ok(rls_test.affected($$update public.exercises set prompt = '{"x":1}' where id = 'rt-e2'$$) = 1,
  'editor can edit exercises');
select rls_test.ok((select count(*) from public.exercise_reports) >= 1, 'editor can triage reports');
select rls_test.ok(rls_test.affected($$update public.user_profiles set display_name = 'Hacked' where user_id = '00000000-0000-0000-0000-00000000000b'$$) = 0,
  'editor cannot edit other users'' profiles');
select rls_test.ok(rls_test.refused($$update public.user_profiles set role = 'admin' where user_id = '00000000-0000-0000-0000-00000000000e'$$),
  'editor cannot promote herself');
rollback;

-- ─── Server (service_role) can still run the weekly reset ───────────────
begin;
set local role service_role;
select public.reset_weekly_xp();
select rls_test.ok(true, 'service_role can call reset_weekly_xp');
rollback;

-- ─── Plans and the paywall (018_subscriptions.sql) ──────────────────────
-- Paywall off (the default): every active exercise is open, as before.
begin;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select rls_test.ok((select count(*) from public.exercises where id = 'rt-e1') = 1, 'paywall off: anon reads active exercises');
select rls_test.ok(rls_test.refused('select count(*) from public.berkut_subscriptions'), 'anon cannot read plans');
select rls_test.ok(rls_test.refused('select count(*) from public.berkut_billing_settings'), 'anon cannot read billing settings');
select rls_test.ok(rls_test.refused('select count(*) from public.berkut_stripe_events'), 'anon cannot read stripe events');
select rls_test.ok(rls_test.refused($$select public.berkut_apply_subscription('00000000-0000-0000-0000-00000000000a', 'yearly', 'active', null, false, null, null)$$),
  'anon cannot write a plan');
select rls_test.ok(rls_test.refused($$select public.berkut_lesson_access('rt-live-l1', '00000000-0000-0000-0000-00000000000a')$$),
  'anon cannot ask about someone else''s access');
select rls_test.ok((select (public.berkut_paywall()->>'on')::boolean) = false, 'anon can read the paywall switch');
select rls_test.ok((select (public.berkut_paywall()->>'founding_open')::boolean) = true, 'the founding price is open until closed by hand');
select rls_test.ok(rls_test.refused('select count(*) from public.berkut_support_payments'), 'anon cannot read support payments');
select rls_test.ok(rls_test.refused($$select public.berkut_record_support('00000000-0000-0000-0000-00000000000a', 'cs_test_x', 500, 'usd')$$),
  'anon cannot record a support payment');
rollback;

-- Paywall on, rt-live not a free unit, alice has a plan, bob has none.
begin;
update public.berkut_billing_settings set value = 'on' where key = 'paywall';
update public.berkut_billing_settings set value = 'u0,u1' where key = 'free_units';
select public.berkut_apply_subscription('00000000-0000-0000-0000-00000000000a', 'yearly', 'active',
  now() + interval '30 days', false, 'cus_TestAlice', 'sub_TestAlice');

set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select rls_test.ok((select count(*) from public.exercises where id = 'rt-e1') = 0, 'paywall on: anon cannot read paid exercises');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
select rls_test.ok((select count(*) from public.exercises where id = 'rt-e1') = 0, 'paywall on: bob without a plan cannot read paid exercises');
select rls_test.ok((select count(*) from public.berkut_subscriptions) = 0, 'bob cannot see alice''s plan');
select rls_test.ok(rls_test.refused($$insert into public.berkut_subscriptions (user_id, plan, status) values ('00000000-0000-0000-0000-00000000000b', 'comp', 'active')$$),
  'bob cannot give himself a plan');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
select rls_test.ok((select count(*) from public.exercises where id = 'rt-e1') = 1, 'paywall on: alice with a plan reads paid exercises');
select rls_test.ok((select count(*) from public.berkut_subscriptions) = 1, 'alice sees her own plan');
select rls_test.ok(rls_test.refused($$update public.berkut_subscriptions set current_period_end = null$$), 'alice cannot change her plan');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000e', true);
select rls_test.ok((select count(*) from public.exercises where id = 'rt-e1') = 1, 'paywall on: editors still read every exercise');
reset role;

-- A free unit stays open to everyone.
update public.berkut_billing_settings set value = 'u0,rt-live' where key = 'free_units';
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select rls_test.ok((select count(*) from public.exercises where id = 'rt-e1') = 1, 'paywall on: anon reads a free unit''s exercises');
reset role;

-- An expired plan stops access; a comp plan isn't overwritten by Stripe.
update public.berkut_billing_settings set value = 'u0' where key = 'free_units';
update public.berkut_subscriptions set current_period_end = now() - interval '5 days'
  where user_id = '00000000-0000-0000-0000-00000000000a';
select rls_test.ok(public.berkut_lesson_access('rt-live-l1', '00000000-0000-0000-0000-00000000000a') = 'locked', 'an expired plan is locked');
select public.berkut_apply_subscription('00000000-0000-0000-0000-00000000000b', 'comp', 'active', null, false, null, null);
select public.berkut_apply_subscription('00000000-0000-0000-0000-00000000000b', 'monthly', 'canceled', now(), false, 'cus_TestBob', 'sub_TestBob');
select rls_test.ok((select plan from public.berkut_subscriptions where user_id = '00000000-0000-0000-0000-00000000000b') = 'comp',
  'Stripe never overwrites a comp plan');
select rls_test.ok(public.berkut_lesson_access('rt-live-l1', '00000000-0000-0000-0000-00000000000b') = 'plan', 'a comp plan opens paid lessons');
rollback;

-- Support payments: each learner sees only their own; a retried webhook adds nothing.
begin;
select public.berkut_record_support('00000000-0000-0000-0000-00000000000a', 'cs_test_Alice1', 500, 'usd');
select public.berkut_record_support('00000000-0000-0000-0000-00000000000a', 'cs_test_Alice1', 500, 'usd');
select public.berkut_record_support('00000000-0000-0000-0000-00000000000b', 'cs_test_Bob1', 1000, 'usd');
select rls_test.ok((select count(*) from public.berkut_support_payments) = 2, 'a retried support payment is recorded once');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
select rls_test.ok((select count(*) from public.berkut_support_payments) = 1, 'alice sees only her own support payment');
select rls_test.ok(rls_test.refused($$insert into public.berkut_support_payments (user_id, stripe_checkout_session_id, amount_total, currency) values ('00000000-0000-0000-0000-00000000000a', 'cs_test_fake', 1, 'usd')$$),
  'alice cannot add a support payment');
select rls_test.ok(rls_test.refused($$select public.berkut_lesson_access('rt-live-l1', '00000000-0000-0000-0000-00000000000a')$$) and
  (select count(*) from public.berkut_support_payments where amount_total = 1000) = 0, 'a support payment opens nothing and stays private');
rollback;
