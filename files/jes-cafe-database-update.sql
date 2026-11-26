-- ============================================================
-- Cafe POS / JES Cafe - daily reset, discard order, branding
-- Run this once in the Supabase SQL editor, after 0001-0004.
-- Safe to run again.
-- ============================================================

-- ---------- brand name ----------
update public.settings
set cafe_name = 'JES Cafe',
    updated_at = now()
where id = 1
  and (cafe_name is null
       or btrim(cafe_name) = ''
       or cafe_name in ('My Cafe', 'Cafe POS'));

-- ---------- "today" window ----------
-- NULL means: a day starts at local midnight, exactly as before.
-- A timestamp means: the owner pressed "Reset day", so today's bills,
-- sales and counters start from that moment. Nothing is deleted.
alter table public.settings
  add column if not exists day_started_at timestamptz;

-- ---------- manual reset ----------
create or replace function public.reset_day(p_note text default null)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_start timestamptz := now();
begin
  if not public.is_owner() then
    raise exception 'Only the owner can reset the day' using errcode = '42501';
  end if;

  update public.settings
  set day_started_at = v_start,
      updated_at = v_start
  where id = 1;

  -- tables left marked busy with no open order are freed
  update public.cafe_tables t
  set status = 'available', updated_at = v_start
  where t.status = 'occupied'
    and not exists (
      select 1 from public.orders o
      where o.table_id = t.id and o.status in ('new', 'confirmed', 'ready')
    );

  perform public.log_audit('day_reset', 'settings', '1',
    jsonb_build_object('started_at', v_start, 'note', nullif(btrim(coalesce(p_note, '')), '')));

  return v_start;
end;
$$;

-- ---------- discard a sample / test order ----------
-- Removes the order (and its bill/payment, if it was already billed) so it
-- does not count in any total. The action is written to the audit log.
create or replace function public.discard_order(p_order_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can discard an order' using errcode = '42501';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;

  -- keep an audit trail before the rows disappear
  perform public.log_audit('order_discarded', 'orders', p_order_id::text,
    jsonb_build_object(
      'order_number', v_order.order_number,
      'status', v_order.status::text,
      'total', v_order.total,
      'table_id', v_order.table_id,
      'reason', nullif(btrim(coalesce(p_reason, '')), '')
    ));

  delete from public.payments where order_id = p_order_id;
  delete from public.bills where order_id = p_order_id;
  delete from public.orders where id = p_order_id;

  if v_order.table_id is not null then
    update public.cafe_tables t
    set status = 'available', updated_at = now()
    where t.id = v_order.table_id
      and not exists (
        select 1 from public.orders o
        where o.table_id = t.id and o.status in ('new', 'confirmed', 'ready')
      );
  end if;
end;
$$;

revoke execute on function public.reset_day(text) from public;
revoke execute on function public.discard_order(uuid, text) from public;
grant execute on function public.reset_day(text) to authenticated;
grant execute on function public.discard_order(uuid, text) to authenticated;

-- settings changes should reach every open device
do $$
begin
  alter publication supabase_realtime add table public.settings;
exception when duplicate_object then null;
end $$;
