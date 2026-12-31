-- Berkut: paid plans (Berkut Plus), the paywall and the Stripe bookkeeping.
-- Built the same way as Shedwig Holmes' family plans (shedwig-holmes-app
-- migration 0003), which share this Supabase project and Stripe account.
-- Touches only berkut_ objects plus the read policy on public.exercises;
-- never a shedwig_ one. Idempotent (safe to re-run). No rows are deleted.
--
-- How it works:
--   * Plans are written only by the server: the berkut-stripe-webhook Edge
--     Function calls berkut_apply_subscription() with the service role. A
--     learner can read their own plan row and nothing else; never write it.
--   * Card and address details stay at Stripe. We keep Stripe's ids, the
--     plan, its status and when it renews.
--   * A 'comp' plan is a free plan granted by hand. Stripe never overwrites it.
--   * A support payment is a one-time payment of an amount the learner picks,
--     to help improve Berkut. It unlocks nothing; we keep the amount and when.
--   * The paywall is OFF until launch (setting paywall = 'on'). While it's
--     off every active lesson stays open to everyone, exactly as before.
--     When it's on, lessons in the free units (setting free_units, e.g.
--     'u0,u1') stay open and the rest need a plan.

-- 1. Plans -------------------------------------------------------------------
create table if not exists public.berkut_subscriptions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan text not null check (plan in ('monthly', 'yearly', 'founding_yearly', 'comp')),
  status text not null check (status in ('active', 'trialing', 'past_due', 'unpaid', 'canceled', 'incomplete', 'incomplete_expired', 'paused')),
  current_period_end timestamptz,           -- null: no end (comp plans)
  cancel_at_period_end boolean not null default false,
  stripe_customer_id text unique check (stripe_customer_id is null or stripe_customer_id ~ '^cus_[A-Za-z0-9]+$'),
  stripe_subscription_id text unique check (stripe_subscription_id is null or stripe_subscription_id ~ '^sub_[A-Za-z0-9]+$'),
  updated_at timestamptz not null default now()
);
alter table public.berkut_subscriptions enable row level security;

drop policy if exists "learners read their own plan" on public.berkut_subscriptions;
create policy "learners read their own plan" on public.berkut_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "admins read plans" on public.berkut_subscriptions;
create policy "admins read plans" on public.berkut_subscriptions
  for select to authenticated using ((select public.is_admin()));

revoke all on public.berkut_subscriptions from public, anon, authenticated;
grant select on public.berkut_subscriptions to authenticated;

-- 2. Stripe events already handled (so a retried webhook is a no-op) --------
create table if not exists public.berkut_stripe_events (
  id text primary key check (id ~ '^evt_[A-Za-z0-9]+$'),
  type text not null,
  received_at timestamptz not null default now()
);
alter table public.berkut_stripe_events enable row level security;
revoke all on public.berkut_stripe_events from public, anon, authenticated;

-- 2b. One-time support payments --------------------------------------------
create table if not exists public.berkut_support_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  stripe_checkout_session_id text not null unique check (stripe_checkout_session_id ~ '^cs_[A-Za-z0-9_]+$'),
  amount_total int not null check (amount_total >= 0),
  currency text not null check (currency ~ '^[a-z]{3}$'),
  created_at timestamptz not null default now()
);
create index if not exists berkut_support_payments_user_id_idx on public.berkut_support_payments (user_id);
alter table public.berkut_support_payments enable row level security;

drop policy if exists "learners read their own support payments" on public.berkut_support_payments;
create policy "learners read their own support payments" on public.berkut_support_payments
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "admins read support payments" on public.berkut_support_payments;
create policy "admins read support payments" on public.berkut_support_payments
  for select to authenticated using ((select public.is_admin()));

revoke all on public.berkut_support_payments from public, anon, authenticated;
grant select on public.berkut_support_payments to authenticated;

-- 3. Billing settings (webhook signing secret, launch switches) --------------
-- Never readable through the API roles; only the service role reads them.
create table if not exists public.berkut_billing_settings (
  key text primary key check (key ~ '^[a-z_]{1,40}$'),
  value text not null,
  updated_at timestamptz not null default now()
);
alter table public.berkut_billing_settings enable row level security;
revoke all on public.berkut_billing_settings from public, anon, authenticated;

-- Defaults: the paywall off, sales closed, Berkut's address and the free units.
-- Existing rows are kept, so re-running never undoes a launch.
insert into public.berkut_billing_settings (key, value) values
  ('site_url', 'https://www.berkutai.com'),
  ('paywall', 'off'),
  ('sales_open', 'no'),
  ('free_units', 'u0,u1'),
  -- The founding price is on offer while founding_open = 'yes' (or until the
  -- optional founding_until date). No fixed end: it's closed by hand.
  ('founding_open', 'yes')
on conflict (key) do nothing;

-- 4. Who may read a lesson ---------------------------------------------------
-- True while user p_user_id has a plan that gives access. past_due keeps
-- access for a few days while Stripe retries the card.
create or replace function public.berkut_user_has_plan(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user_id is not null and exists (
    select 1 from public.berkut_subscriptions s
    where s.user_id = p_user_id
      and s.status in ('active', 'trialing', 'past_due')
      and (s.current_period_end is null or s.current_period_end > now() - interval '3 days')
  )
$$;

-- 'open' (paywall off), 'free' (a free unit), 'plan' (the learner's plan),
-- 'staff' (an admin or editor) or 'locked'. Null when there is no such lesson.
-- The API asks this for every lesson it serves; RLS on exercises asks it too.
create or replace function public.berkut_lesson_access(p_lesson_id text, p_user_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when l.id is null then null
    when coalesce((select value from public.berkut_billing_settings where key = 'paywall'), 'off') <> 'on' then 'open'
    when l.unit_id = any (string_to_array(replace(coalesce(
           (select value from public.berkut_billing_settings where key = 'free_units'), ''), ' ', ''), ',')) then 'free'
    when public.berkut_user_has_plan(p_user_id) then 'plan'
    when exists (select 1 from public.user_profiles p where p.user_id = p_user_id
                 and p.role in ('content_editor', 'admin', 'super_admin')) then 'staff'
    else 'locked'
  end
  from (select 1) one left join public.lessons l on l.id = p_lesson_id
$$;

-- The caller's own access, for RLS and for the app.
create or replace function public.berkut_can_read_lesson(p_lesson_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.berkut_lesson_access(p_lesson_id, (select auth.uid())) <> 'locked', false)
$$;

-- What the app needs to draw locks: is the paywall on, which units are free.
-- The same for everyone, so it's safe for anon.
create or replace function public.berkut_paywall() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'on', coalesce((select value from public.berkut_billing_settings where key = 'paywall'), 'off') = 'on',
    'sales_open', coalesce((select value from public.berkut_billing_settings where key = 'sales_open'), 'no') = 'yes',
    'free_units', to_jsonb(string_to_array(replace(coalesce(
      (select value from public.berkut_billing_settings where key = 'free_units'), ''), ' ', ''), ',')),
    'founding_open', coalesce((select value from public.berkut_billing_settings where key = 'founding_open'), 'no') = 'yes'
      or coalesce((select value from public.berkut_billing_settings where key = 'founding_until') ~ '^\d{4}-\d{2}-\d{2}'
        and (select value from public.berkut_billing_settings where key = 'founding_until')::timestamptz > now(), false))
$$;

-- Exercises of paid lessons need a plan once the paywall is on. With the
-- paywall off this is the same rule as before (active, or an admin).
drop policy if exists "exercises read active" on public.exercises;
create policy "exercises read active" on public.exercises
  for select using (
    (status = 'active' and (select public.berkut_can_read_lesson(lesson_id)))
    or (select public.is_admin())
  );

-- 5. Server-side writers (service role only) ---------------------------------
-- Stripe is the source of truth: the webhook fetches the subscription from
-- Stripe and passes its current state here, so events arriving out of order
-- can't leave a stale status behind.
create or replace function public.berkut_apply_subscription(
  p_user_id uuid, p_plan text, p_status text, p_current_period_end timestamptz,
  p_cancel_at_period_end boolean, p_customer text, p_subscription text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.berkut_subscriptions as s
    (user_id, plan, status, current_period_end, cancel_at_period_end, stripe_customer_id, stripe_subscription_id, updated_at)
  values (p_user_id, p_plan, p_status, p_current_period_end, coalesce(p_cancel_at_period_end, false), p_customer, p_subscription, now())
  on conflict (user_id) do update set
    plan = excluded.plan, status = excluded.status, current_period_end = excluded.current_period_end,
    cancel_at_period_end = excluded.cancel_at_period_end, stripe_customer_id = excluded.stripe_customer_id,
    stripe_subscription_id = excluded.stripe_subscription_id, updated_at = now()
  where s.plan <> 'comp'
    -- an old subscription's 'canceled' must not end a newer active one
    and (s.stripe_subscription_id is null or s.stripe_subscription_id = excluded.stripe_subscription_id
         or excluded.status in ('active', 'trialing'));
end $$;

-- What checkout needs to know about a learner: their Stripe customer (so a
-- second checkout reuses it), whether they have a plan now, and whether they
-- are a Berkut admin (who may try test checkout before launch).
create or replace function public.berkut_billing_profile(p_user_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'customer', (select stripe_customer_id from public.berkut_subscriptions where user_id = p_user_id),
    'member', exists (
      select 1 from public.berkut_subscriptions s
      where s.user_id = p_user_id and s.status in ('active', 'trialing', 'past_due')
        and (s.current_period_end is null or s.current_period_end > now())),
    'renewing', exists (
      select 1 from public.berkut_subscriptions s
      where s.user_id = p_user_id and s.plan <> 'comp' and not s.cancel_at_period_end
        and s.status in ('active', 'trialing', 'past_due', 'unpaid')),
    'admin', exists (
      select 1 from public.user_profiles p
      where p.user_id = p_user_id and p.role in ('admin', 'super_admin')))
$$;

-- Returns true the first time an event id is seen, false for a retry.
create or replace function public.berkut_claim_stripe_event(p_id text, p_type text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.berkut_stripe_events (id, type) values (p_id, p_type);
  return true;
exception when unique_violation then
  return false;
end $$;

create or replace function public.berkut_record_support(
  p_user_id uuid, p_session text, p_amount int, p_currency text
) returns void
language sql security definer set search_path = '' as $$
  insert into public.berkut_support_payments (user_id, stripe_checkout_session_id, amount_total, currency)
  values (p_user_id, p_session, p_amount, p_currency)
  on conflict (stripe_checkout_session_id) do nothing
$$;

create or replace function public.berkut_billing_setting(p_key text) returns text
language sql stable security definer set search_path = '' as $$
  select value from public.berkut_billing_settings where key = p_key
$$;

create or replace function public.berkut_set_billing_setting(p_key text, p_value text) returns void
language sql security definer set search_path = '' as $$
  insert into public.berkut_billing_settings (key, value) values (p_key, p_value)
  on conflict (key) do update set value = excluded.value, updated_at = now()
$$;

do $$
declare f text;
begin
  -- Service role only.
  foreach f in array array[
    'public.berkut_user_has_plan(uuid)',
    'public.berkut_lesson_access(text, uuid)',
    'public.berkut_apply_subscription(uuid, text, text, timestamptz, boolean, text, text)',
    'public.berkut_billing_profile(uuid)',
    'public.berkut_claim_stripe_event(text, text)',
    'public.berkut_record_support(uuid, text, int, text)',
    'public.berkut_billing_setting(text)',
    'public.berkut_set_billing_setting(text, text)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- Report only on the caller (RLS calls the first for every role).
  foreach f in array array[
    'public.berkut_can_read_lesson(text)',
    'public.berkut_paywall()'
  ] loop
    execute format('revoke execute on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated, service_role', f);
  end loop;
end $$;

-- 6. Timestamps --------------------------------------------------------------
drop trigger if exists berkut_subscriptions_touch on public.berkut_subscriptions;
create trigger berkut_subscriptions_touch before update on public.berkut_subscriptions
  for each row execute function public.set_updated_at();
