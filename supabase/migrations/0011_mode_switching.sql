-- ============================================================
-- JES Cafe - mode switching (service <-> kitchen)
-- Run this once in the Supabase SQL editor, after 0010. Safe to run again.
--
-- Every screen now has a switch: the owner and service staff can open the
-- kitchen board, and the kitchen can open the service menu. This update lets
-- *service staff* actually work the kitchen board (confirm an order, tick
-- items ready, mark the order ready) instead of only looking at it.
--
-- Nothing else changes: prices, billing, cancellation and table transfer keep
-- the same rules as before.
-- ============================================================

-- ------------------------------------------------------------
-- set_order_status: confirm / mark ready. Same as 0009, now also for service.
-- ------------------------------------------------------------
drop function if exists public.set_order_status(uuid, public.order_status);
drop function if exists public.set_order_status(uuid, public.order_status, text);

create function public.set_order_status(
  p_order_id uuid,
  p_status public.order_status,
  p_device_id text default null
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
begin
  if public.current_role_name() not in ('owner', 'kitchen', 'service') then
    raise exception 'Only the kitchen, service staff or the owner can move an order along' using errcode = '42501';
  end if;
  if p_status not in ('confirmed', 'ready') then
    raise exception 'Kitchen can only confirm an order or mark it ready. Billing closes the order.';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if v_order.status in ('completed', 'cancelled') then
    raise exception 'This order is already closed';
  end if;
  if p_status = 'confirmed' and v_order.status <> 'new' then
    raise exception 'Only a new order can be confirmed';
  end if;
  if p_status = 'ready' and v_order.status <> 'confirmed' then
    raise exception 'Confirm the order before marking it ready';
  end if;

  update public.orders
  set status = p_status,
      actor_device = nullif(btrim(coalesce(p_device_id, '')), ''),
      version = v_order.version + 1,
      updated_at = now()
  where id = p_order_id;

  insert into public.order_status_history (order_id, from_status, to_status, changed_by)
  values (p_order_id, v_order.status, p_status, auth.uid());

  perform public.log_audit('order_' || p_status::text, 'orders', p_order_id::text, '{}'::jsonb);

  select * into v_order from public.orders where id = p_order_id;
  return v_order;
end;
$$;

revoke execute on function public.set_order_status(uuid, public.order_status, text) from public;
grant execute on function public.set_order_status(uuid, public.order_status, text) to authenticated;

-- ------------------------------------------------------------
-- set_item_status: the small "ready" tick on each line. Now also for service.
-- ------------------------------------------------------------
create or replace function public.set_item_status(p_item_id uuid, p_status public.item_status)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.order_items;
begin
  if public.current_role_name() not in ('owner', 'kitchen', 'service') then
    raise exception 'Only the kitchen, service staff or the owner can update items' using errcode = '42501';
  end if;

  select * into v_item from public.order_items where id = p_item_id for update;
  if not found then
    raise exception 'Order item not found';
  end if;
  if v_item.status = p_status then
    return;
  end if;

  update public.order_items set status = p_status, updated_at = now() where id = p_item_id;
  update public.orders set updated_at = now() where id = v_item.order_id;

  insert into public.item_status_history (order_item_id, from_status, to_status, changed_by)
  values (p_item_id, v_item.status, p_status, auth.uid());
end;
$$;

revoke execute on function public.set_item_status(uuid, public.item_status) from public;
grant execute on function public.set_item_status(uuid, public.item_status) to authenticated;

-- ------------------------------------------------------------
-- Check the result.
-- ------------------------------------------------------------
select p.proname as function, pg_get_function_identity_arguments(p.oid) as args
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('set_order_status', 'set_item_status')
order by p.proname;
