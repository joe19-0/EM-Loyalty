-- 1. Add total_visits if missing (safe on existing data)
alter table public.profiles
  add column if not exists total_visits int4 not null default 0 check (total_visits >= 0);

-- 2. Backfill total_visits from existing approved visits
update public.profiles p
   set total_visits = sub.cnt
  from (
    select customer_id, count(*)::int4 as cnt
      from public.visit_requests
     where status = 'approved'
     group by customer_id
  ) sub
 where p.id = sub.customer_id
   and p.total_visits < sub.cnt;

-- 3. Unified decide_visit_request: +1 total_visits, advance stamps/rewards using settings.stamps_required
create or replace function public.decide_visit_request(p_request bigint, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_customer uuid;
  v_needed   int;
  v_status   text := case when p_approve then 'approved' else 'rejected' end;
begin
  if public.my_role() is distinct from 'owner' then
    raise exception 'Only the owner can do this';
  end if;

  update public.visit_requests
     set status = v_status, decided_at = now(), decided_by = auth.uid()
   where id = p_request and status = 'pending'
   returning customer_id into v_customer;
  if v_customer is null then
    raise exception 'Request not found or already decided';
  end if;

  if p_approve then
    select stamps_required into v_needed from public.settings where id = 1;
    update public.profiles
       set stamps       = case when stamps + 1 >= v_needed then 0 else stamps + 1 end,
           rewards      = rewards + case when stamps + 1 >= v_needed then 1 else 0 end,
           total_visits = total_visits + 1
     where id = v_customer;
  end if;

  insert into public.audit_log (actor_id, action, target_id, details)
  values (auth.uid(), 'visit_' || v_status, v_customer, jsonb_build_object('request_id', p_request));
end $$;

-- 4. Unified redeem_reward: decrement rewards only (total_visits untouched)
create or replace function public.redeem_reward(p_customer uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(public.my_role(), '') not in ('cashier','owner') then
    raise exception 'Not allowed';
  end if;
  update public.profiles set rewards = rewards - 1
   where id = p_customer and rewards > 0;
  if not found then
    raise exception 'No reward available';
  end if;
  insert into public.audit_log (actor_id, action, target_id)
  values (auth.uid(), 'reward_redeemed', p_customer);
end $$;