-- ============================================================
-- JES Cafe - staff cancellation + phone notifications
-- Run this once in the Supabase SQL editor, after 0001-0005.
-- Safe to run again.
-- ============================================================

-- ---------- cancel from any staff panel, no reason needed ----------
-- Owner, service staff and kitchen staff can all cancel an order.
-- The app now asks only "Are you sure you want to cancel?" so an empty
-- reason is stored as "Cancelled" and the cancelled order still leaves
-- every active view on every connected device.
create or replace function public.cancel_order(p_order_id uuid, p_reason text default null)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_reason text := coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Cancelled');
begin
  if public.current_role_name() not in ('owner', 'service', 'kitchen') then
    raise exception 'You are not allowed to cancel orders' using errcode = '42501';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if v_order.status = 'completed' then
    raise exception 'A paid order cannot be cancelled';
  end if;
  if v_order.status = 'cancelled' then
    return v_order;
  end if;

  update public.orders
  set status = 'cancelled',
      cancel_reason = v_reason,
      cancelled_at = now(),
      cancelled_by = auth.uid(),
      version = v_order.version + 1,
      updated_at = now()
  where id = p_order_id;

  if v_order.table_id is not null then
    update public.cafe_tables t set status = 'available', updated_at = now()
    where t.id = v_order.table_id
      and not exists (
        select 1 from public.orders o
        where o.table_id = t.id and o.id <> p_order_id and o.status in ('new', 'confirmed', 'ready')
      );
  end if;

  insert into public.order_status_history (order_id, from_status, to_status, changed_by, note)
  values (p_order_id, v_order.status, 'cancelled', auth.uid(), v_reason);

  perform public.log_audit('order_cancelled', 'orders', p_order_id::text,
    jsonb_build_object('reason', v_reason, 'order_number', v_order.order_number));

  select * into v_order from public.orders where id = p_order_id;
  return v_order;
end;
$$;

revoke execute on function public.cancel_order(uuid, text) from public;
grant execute on function public.cancel_order(uuid, text) to authenticated;

-- ---------- notification subscriptions ----------
-- One row per phone/computer that turned notifications on for a role.
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  role public.user_role,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;

drop policy if exists push_subscriptions_own on public.push_subscriptions;
create policy push_subscriptions_own on public.push_subscriptions
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- The device that sends an alert asks this function for the phones that
-- should hear it. Roles are decided here, never by the app.
create or replace function public.push_subscriptions_for_event(p_event text)
returns table (endpoint text, p256dh text, auth text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_roles public.user_role[];
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  if p_event = 'order_new' then
    v_roles := array['owner', 'kitchen']::public.user_role[];
  elsif p_event = 'order_ready' then
    v_roles := array['owner', 'service']::public.user_role[];
  else
    raise exception 'Unknown notification event';
  end if;

  return query
    select s.endpoint, s.p256dh, s.auth
    from public.push_subscriptions s
    where s.role = any (v_roles)
      and s.user_id <> auth.uid();
end;
$$;

revoke execute on function public.push_subscriptions_for_event(text) from public;
grant execute on function public.push_subscriptions_for_event(text) to authenticated;
