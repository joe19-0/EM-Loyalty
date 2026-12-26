-- ============================================================================
-- EM Loyalty: Complete Standalone Database Setup (Username Auth + Direct Stamps Catalog)
-- Paste this ENTIRE file into the SQL Editor of a brand-new Supabase project
-- and run it once. Safe and self-contained.
-- ============================================================================

-- ========== 1. TABLES (dependency order) ==========

create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  username     text,
  email        text,
  full_name    text not null default '',
  phone        text check (phone is null or phone ~ '^01[0125][0-9]{8}$'),
  role         text not null default 'customer' check (role in ('owner', 'cashier', 'customer')),
  qr_code      uuid not null unique default gen_random_uuid(),
  stamps       int  not null default 0 check (stamps >= 0),
  total_visits int4 not null default 0 check (total_visits >= 0),
  rewards      int  not null default 0 check (rewards >= 0),
  created_at   timestamptz not null default now()
);

-- Ensure username exists even if profiles was created earlier without it
alter table public.profiles
  add column if not exists username text;

-- Allow multiple NULL/empty usernames, enforce uniqueness on normalized usernames
create unique index if not exists profiles_username_unique
  on public.profiles (lower(username))
  where username is not null and username <> '';

-- Allow multiple NULL/empty phones, enforce uniqueness on real Egyptian mobile numbers
create unique index if not exists profiles_phone_unique
  on public.profiles (phone)
  where phone is not null and phone <> '';

create table if not exists public.settings (
  id              int primary key default 1 check (id = 1),
  stamps_required int not null default 5 check (stamps_required > 0),
  reward_name     text not null default 'Free reward'
);

insert into public.settings (id, stamps_required, reward_name)
values (1, 5, 'Free reward')
on conflict (id) do nothing;

create table if not exists public.rewards_catalog (
  id          bigint generated always as identity primary key,
  name        text not null check (char_length(trim(name)) > 0),
  description text not null default '',
  cost_stamps int  not null check (cost_stamps > 0),
  is_active   boolean not null default true,
  sort_order  int  not null default 0,
  created_at  timestamptz not null default now()
);

-- Seed 4 sample rewards only when the catalog is empty
insert into public.rewards_catalog (name, description, cost_stamps, is_active, sort_order)
select v.name, v.description, v.cost_stamps, v.is_active, v.sort_order
from (values
  ('Express Hand Massage', 'A relaxing 10-minute signature hand care treat.', 3, true, 1),
  ('Complimentary Blow-Dry', 'Fresh salon styling finish on your next visit.', 5, true, 2),
  ('Luxury Glow Facial', 'Full hydrating facial session with premium serums.', 10, true, 3),
  ('VIP Beauty Bundle', 'Hair treatment + classic manicure combo reward.', 15, true, 4)
) as v(name, description, cost_stamps, is_active, sort_order)
where not exists (select 1 from public.rewards_catalog);

create table if not exists public.visit_requests (
  id          bigint generated always as identity primary key,
  customer_id uuid not null references public.profiles(id) on delete cascade,
  cashier_id  uuid references public.profiles(id) on delete set null,
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  decided_by  uuid references public.profiles(id) on delete set null
);

-- A customer can only have one pending visit request at a time
create unique index if not exists one_pending_per_customer
  on public.visit_requests (customer_id)
  where status = 'pending';

create table if not exists public.audit_log (
  id         bigint generated always as identity primary key,
  actor_id   uuid references public.profiles(id) on delete set null,
  action     text not null,
  target_id  uuid references public.profiles(id) on delete set null,
  details    jsonb not null default '{}',
  created_at timestamptz not null default now()
);

-- ========== 2. NEW USER => CUSTOMER PROFILE TRIGGER ==========
-- Role is NEVER read from signup metadata, so nobody can self-assign owner/cashier.
-- Saves full_name, normalized username, and Egyptian mobile phone.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text := nullif(lower(trim(coalesce(new.raw_user_meta_data->>'username', ''))), '');
  v_phone    text := nullif(trim(coalesce(new.raw_user_meta_data->>'phone', '')), '');
  v_name     text := trim(coalesce(new.raw_user_meta_data->>'full_name', ''));
begin
  if v_username is null and new.email is not null then
    v_username := nullif(lower(split_part(new.email, '@', 1)), '');
  end if;

  if v_name = '' then
    v_name := coalesce(v_username, '');
  end if;

  insert into public.profiles (id, username, email, full_name, phone)
  values (new.id, v_username, new.email, v_name, v_phone);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill profiles for any auth users created before running this script
insert into public.profiles (id, username, email, full_name, phone)
select
  u.id,
  coalesce(
    nullif(lower(trim(coalesce(u.raw_user_meta_data->>'username', ''))), ''),
    nullif(lower(split_part(coalesce(u.email, ''), '@', 1)), '')
  ),
  u.email,
  coalesce(nullif(trim(coalesce(u.raw_user_meta_data->>'full_name', '')), ''), split_part(coalesce(u.email, ''), '@', 1)),
  case
    when trim(coalesce(u.raw_user_meta_data->>'phone', '')) ~ '^01[0125][0-9]{8}$'
      then trim(u.raw_user_meta_data->>'phone')
    else null
  end
from auth.users u
on conflict (id) do nothing;

-- ========== 3. SECURITY (RLS + GRANTS) ==========

create or replace function public.my_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select role from public.profiles where id = auth.uid();
$$;

alter table public.profiles        enable row level security;
alter table public.settings        enable row level security;
alter table public.rewards_catalog enable row level security;
alter table public.visit_requests  enable row level security;
alter table public.audit_log       enable row level security;

-- Browser may only SELECT; all writes go through the RPC functions below.
revoke all on public.profiles, public.settings, public.rewards_catalog, public.visit_requests, public.audit_log
  from public, anon, authenticated;
grant select on public.profiles, public.settings, public.rewards_catalog, public.visit_requests, public.audit_log
  to authenticated;

drop policy if exists "read profiles" on public.profiles;
create policy "read profiles"
  on public.profiles for select to authenticated
  using (
    id = auth.uid()
    or public.my_role() = 'owner'
    or (public.my_role() = 'cashier' and role = 'customer')
  );

drop policy if exists "read settings" on public.settings;
create policy "read settings"
  on public.settings for select to authenticated
  using (true);

drop policy if exists "read rewards catalog" on public.rewards_catalog;
create policy "read rewards catalog"
  on public.rewards_catalog for select to authenticated
  using (is_active = true or public.my_role() = 'owner');

drop policy if exists "read visits" on public.visit_requests;
create policy "read visits"
  on public.visit_requests for select to authenticated
  using (
    customer_id = auth.uid()
    or public.my_role() = 'owner'
    or (public.my_role() = 'cashier' and cashier_id = auth.uid())
  );

drop policy if exists "owner reads audit" on public.audit_log;
create policy "owner reads audit"
  on public.audit_log for select to authenticated
  using (public.my_role() = 'owner');

-- ========== 4. RPC FUNCTIONS ==========

-- Cashier or owner requests a visit stamp for a customer
create or replace function public.create_visit_request(p_customer uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if coalesce(public.my_role(), '') not in ('cashier', 'owner') then
    raise exception 'Not allowed';
  end if;
  if not exists (
    select 1 from public.profiles where id = p_customer and role = 'customer'
  ) then
    raise exception 'Customer not found';
  end if;

  insert into public.visit_requests (customer_id, cashier_id)
  values (p_customer, auth.uid())
  returning id into v_id;

  insert into public.audit_log (actor_id, action, target_id, details)
  values (auth.uid(), 'visit_requested', p_customer, jsonb_build_object('request_id', v_id));

  return v_id;
exception
  when unique_violation then
    raise exception 'This customer already has a pending request';
end;
$$;

-- Owner approves or rejects a pending visit request.
-- Approval increments BOTH spendable stamps (+1) and lifetime total_visits (+1).
create or replace function public.decide_visit_request(p_request bigint, p_approve boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer uuid;
  v_status   text := case when p_approve then 'approved' else 'rejected' end;
begin
  if public.my_role() is distinct from 'owner' then
    raise exception 'Only the owner can do this';
  end if;

  update public.visit_requests
     set status     = v_status,
         decided_at = now(),
         decided_by = auth.uid()
   where id = p_request
     and status = 'pending'
   returning customer_id into v_customer;

  if v_customer is null then
    raise exception 'Request not found or already decided';
  end if;

  if p_approve then
    update public.profiles
       set stamps       = stamps + 1,
           total_visits = total_visits + 1
     where id = v_customer;
  end if;

  insert into public.audit_log (actor_id, action, target_id, details)
  values (auth.uid(), 'visit_' || v_status, v_customer, jsonb_build_object('request_id', p_request));
end;
$$;

-- Cashier or owner redeems an active reward from rewards_catalog.
-- Atomically deducts cost_stamps from profiles.stamps; total_visits is never touched.
create or replace function public.redeem_reward(p_customer uuid, p_reward_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_cost int;
begin
  if coalesce(public.my_role(), '') not in ('cashier', 'owner') then
    raise exception 'Not allowed';
  end if;

  select name, cost_stamps
    into v_name, v_cost
    from public.rewards_catalog
   where id = p_reward_id
     and is_active = true;

  if not found then
    raise exception 'Reward is unavailable or inactive';
  end if;

  update public.profiles
     set stamps = stamps - v_cost
   where id = p_customer
     and role = 'customer'
     and stamps >= v_cost;

  if not found then
    raise exception 'Not enough stamps to redeem this reward';
  end if;

  insert into public.audit_log (actor_id, action, target_id, details)
  values (
    auth.uid(),
    'reward_redeemed',
    p_customer,
    jsonb_build_object(
      'reward_id', p_reward_id,
      'reward_name', v_name,
      'stamps_spent', v_cost
    )
  );
end;
$$;

-- Owner creates or updates a reward in rewards_catalog
create or replace function public.upsert_reward(
  p_id          bigint,
  p_name        text,
  p_description text,
  p_cost_stamps int,
  p_is_active   boolean,
  p_sort_order  int
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id   bigint;
  v_name text := trim(coalesce(p_name, ''));
  v_desc text := trim(coalesce(p_description, ''));
begin
  if public.my_role() is distinct from 'owner' then
    raise exception 'Only the owner can manage rewards';
  end if;
  if v_name = '' then
    raise exception 'Reward name is required';
  end if;
  if p_cost_stamps is null or p_cost_stamps <= 0 then
    raise exception 'Stamp cost must be at least 1';
  end if;

  if p_id is null then
    insert into public.rewards_catalog (name, description, cost_stamps, is_active, sort_order)
    values (v_name, v_desc, p_cost_stamps, coalesce(p_is_active, true), coalesce(p_sort_order, 0))
    returning id into v_id;

    insert into public.audit_log (actor_id, action, details)
    values (
      auth.uid(),
      'reward_created',
      jsonb_build_object('reward_id', v_id, 'reward_name', v_name, 'cost_stamps', p_cost_stamps)
    );
  else
    update public.rewards_catalog
       set name        = v_name,
           description = v_desc,
           cost_stamps = p_cost_stamps,
           is_active   = coalesce(p_is_active, is_active),
           sort_order  = coalesce(p_sort_order, sort_order)
     where id = p_id
     returning id into v_id;

    if v_id is null then
      raise exception 'Reward not found';
    end if;

    insert into public.audit_log (actor_id, action, details)
    values (
      auth.uid(),
      'reward_updated',
      jsonb_build_object(
        'reward_id', v_id,
        'reward_name', v_name,
        'cost_stamps', p_cost_stamps,
        'is_active', coalesce(p_is_active, true)
      )
    );
  end if;

  return v_id;
end;
$$;

-- Owner deletes a reward from rewards_catalog
create or replace function public.delete_reward(p_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if public.my_role() is distinct from 'owner' then
    raise exception 'Only the owner can manage rewards';
  end if;

  delete from public.rewards_catalog
   where id = p_id
   returning name into v_name;

  if v_name is null then
    raise exception 'Reward not found';
  end if;

  insert into public.audit_log (actor_id, action, details)
  values (
    auth.uid(),
    'reward_deleted',
    jsonb_build_object('reward_id', p_id, 'reward_name', v_name)
  );
end;
$$;

-- Owner promotes or demotes users between customer and cashier
create or replace function public.set_user_role(p_user uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.my_role() is distinct from 'owner' then
    raise exception 'Only the owner can do this';
  end if;
  if p_role is null or p_role not in ('cashier', 'customer') then
    raise exception 'Invalid role';
  end if;

  update public.profiles
     set role = p_role
   where id = p_user
     and role <> 'owner';

  if not found then
    raise exception 'User not found or is an owner';
  end if;

  insert into public.audit_log (actor_id, action, target_id, details)
  values (auth.uid(), 'role_changed', p_user, jsonb_build_object('new_role', p_role));
end;
$$;

-- Lock down all functions from public/anon; grant runtime RPCs to authenticated
revoke execute on function
  public.handle_new_user(),
  public.my_role(),
  public.create_visit_request(uuid),
  public.decide_visit_request(bigint, boolean),
  public.redeem_reward(uuid, bigint),
  public.upsert_reward(bigint, text, text, int, boolean, int),
  public.delete_reward(bigint),
  public.set_user_role(uuid, text)
  from public, anon, authenticated;

grant execute on function
  public.my_role(),
  public.create_visit_request(uuid),
  public.decide_visit_request(bigint, boolean),
  public.redeem_reward(uuid, bigint),
  public.upsert_reward(bigint, text, text, int, boolean, int),
  public.delete_reward(bigint),
  public.set_user_role(uuid, text)
  to authenticated;

-- ========== 5. REAL-TIME UPDATES ==========

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'visit_requests'
  ) then
    alter publication supabase_realtime add table public.visit_requests;
  end if;

  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;

  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'rewards_catalog'
  ) then
    alter publication supabase_realtime add table public.rewards_catalog;
  end if;
end $$;