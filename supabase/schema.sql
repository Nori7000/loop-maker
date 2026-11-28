-- LoopMaker: table holding each user's subscription state.
-- Paste this into the Supabase SQL Editor and run it once. Safe to run again.
-- Only the server (the Stripe webhook, using the service_role key) writes to it.
-- A signed-in user can read only their own row.

create table if not exists public.subscriptions (
  user_id                uuid primary key references auth.users (id) on delete cascade,
  stripe_customer_id     text,
  stripe_subscription_id text,
  status                 text,          -- Stripe status: active / trialing / past_due / canceled ...
  current_period_end     timestamptz,   -- end of the paid period (members until then)
  cancel_at_period_end   boolean not null default false,
  updated_at             timestamptz not null default now()
);

alter table public.subscriptions enable row level security;
drop policy if exists "own subscription readable" on public.subscriptions;
create policy "own subscription readable" on public.subscriptions
  for select to authenticated using ((select auth.uid()) = user_id);

revoke insert, update, delete on public.subscriptions from anon, authenticated;
revoke select on public.subscriptions from anon;
