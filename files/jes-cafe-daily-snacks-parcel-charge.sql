-- ============================================================
-- JES Cafe - 0023
--   1. daily snacks stock that service staff can set and every screen sees
--   2. an automatic parcel charge (default Rs 5) instead of a "Parcel" item
-- Run this once in the Supabase SQL editor, after 0022. Safe to run again.
--
-- Nothing else changes: orders, edits, bills, discounts, notifications,
-- tables and every existing screen keep working exactly as before.
-- ============================================================

-- ------------------------------------------------------------ 1. snack stock
-- stock_qty = how many were prepared for today (NULL = not counted).
-- `remaining` is worked out from today's orders, so it always matches what is
-- really left - no counter can drift out of step with an edit or a cancel.
alter table public.menu_items
  add column if not exists stock_qty int;

alter table public.menu_items
  drop constraint if exists menu_items_stock_qty_check;
alter table public.menu_items
  add constraint menu_items_stock_qty_check check (stock_qty is null or stock_qty >= 0);

alter table public.menu_items
  add column if not exists is_daily_snack boolean not null default false;

comment on column public.menu_items.stock_qty is
  'How many of this item were prepared for today (NULL = not counted).';
comment on column public.menu_items.is_daily_snack is
  'Shown in the service staff "Daily snacks" list and on kitchen / owner.';

-- The day the cafe counts from: local midnight (Asia/Kolkata), or the moment
-- the owner last pressed "Reset day" when that is later.
create or replace function public.stock_day_start()
returns timestamptz
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_midnight timestamptz;
  v_reset timestamptz;
begin
  v_midnight := date_trunc('day', (now() at time zone 'Asia/Kolkata')) at time zone 'Asia/Kolkata';
  select day_started_at into v_reset from public.settings where id = 1;
  return greatest(v_midnight, coalesce(v_reset, v_midnight));
end;
$$;

-- Every menu item with today's prepared count, sold count and what is left.
create or replace function public.menu_stock()
returns table (
  item_id uuid,
  name text,
  price numeric,
  category_id uuid,
  is_daily_snack boolean,
  stock_qty int,
  sold int,
  remaining int
)
language sql
stable
security definer
set search_path = public
as $$
  select m.id,
         m.name,
         m.price,
         m.category_id,
         m.is_daily_snack,
         m.stock_qty,
         coalesce(s.sold, 0)::int as sold,
         case
           when m.stock_qty is null then null
           else greatest(m.stock_qty - coalesce(s.sold, 0), 0)::int
         end as remaining
  from public.menu_items m
  left join (
    select oi.menu_item_id, sum(oi.quantity) as sold
    from public.order_items oi
    join public.orders o on o.id = oi.order_id
    where o.status <> 'cancelled'
      and o.created_at >= public.stock_day_start()
    group by oi.menu_item_id
  ) s on s.menu_item_id = m.id
  where m.is_active
  order by m.is_daily_snack desc, m.name;
$$;

-- Service staff (and the owner) set today's count. NULL stops counting.
create or replace function public.set_menu_stock(
  p_item_id uuid,
  p_qty int,
  p_snack boolean default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  if public.current_role_name() not in ('owner', 'service') then
    raise exception 'Only service staff or the owner can set snack counts' using errcode = '42501';
  end if;

  update public.menu_items
     set stock_qty = case when p_qty is null then null else greatest(p_qty, 0) end,
         is_daily_snack = coalesce(p_snack, is_daily_snack),
         updated_at = now()
   where id = p_item_id
  returning name into v_name;

  if v_name is null then
    raise exception 'Menu item not found';
  end if;

  perform public.log_audit('menu_stock_set', 'menu_items', p_item_id::text,
    jsonb_build_object('name', v_name, 'stock_qty', p_qty, 'daily_snack', p_snack));
end;
$$;

revoke execute on function public.set_menu_stock(uuid, int, boolean) from public;
grant execute on function public.set_menu_stock(uuid, int, boolean) to authenticated;
grant execute on function public.menu_stock() to authenticated;
grant execute on function public.stock_day_start() to authenticated;

-- ------------------------------------------------------- 2. parcel charge
-- Rs 5 for every parcel on the order, added by the database itself. There is
-- no "Parcel" line any more: turning parcel off takes the charge away again.
alter table public.settings
  add column if not exists parcel_charge numeric(10, 2) not null default 5;

alter table public.orders
  add column if not exists parcel_charge numeric(10, 2) not null default 0;

alter table public.bills
  add column if not exists parcel_charge numeric(10, 2) not null default 0;

comment on column public.settings.parcel_charge is
  'Rupee charge for one parcel, added automatically (default 5).';
comment on column public.orders.parcel_charge is
  'Parcel money already included in this order total.';
comment on column public.bills.parcel_charge is
  'Parcel money frozen on this bill.';

-- ------------------------------------------------------------ totals
create or replace function public.recalc_order_totals(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_subtotal numeric(10, 2);
  v_parcels int;
  v_parcel_total numeric(10, 2);
  v_parcel_unit numeric(10, 2);
  v_base numeric(10, 2);
  v_discount numeric(10, 2);
  v_tax_pct numeric(5, 2);
  v_tax numeric(10, 2);
begin
  select coalesce(sum(price * quantity), 0) into v_subtotal
  from public.order_items where order_id = p_order_id;

  select coalesce(sum(quantity) filter (where parcel), 0) into v_parcels
  from public.order_items where order_id = p_order_id;

  select coalesce(parcel_charge, 0) into v_parcel_unit
  from public.settings where id = 1;

  v_parcel_total := round(coalesce(v_parcel_unit, 0) * coalesce(v_parcels, 0), 2);
  v_base := v_subtotal + v_parcel_total;

  select discount, tax_percent into v_discount, v_tax_pct
  from public.orders where id = p_order_id;

  v_discount := greatest(least(coalesce(v_discount, 0), v_base), 0);
  v_tax := round((v_base - v_discount) * coalesce(v_tax_pct, 0) / 100.0, 2);

  update public.orders
  set subtotal = v_subtotal,
      parcel_charge = v_parcel_total,
      discount = v_discount,
      tax_total = v_tax,
      total = round(v_base - v_discount + v_tax, 2),
      updated_at = now()
  where id = p_order_id;
end;
$$;

-- Ticking / unticking parcel now moves the total straight away on every phone.
create or replace function public.set_item_parcel(p_item_id uuid, p_parcel boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id uuid;
begin
  if auth.uid() is null
     or not exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Only signed-in staff can mark parcels';
  end if;

  update public.order_items oi
     set parcel = coalesce(p_parcel, false),
         updated_at = now()
   where oi.id = p_item_id
     and exists (
       select 1 from public.orders o
       where o.id = oi.order_id and o.status in ('new', 'confirmed', 'ready')
     )
  returning oi.order_id into v_order_id;

  if v_order_id is null then
    raise exception 'That item is no longer on an open order';
  end if;

  perform public.recalc_order_totals(v_order_id);
end $$;

revoke execute on function public.set_item_parcel(uuid, boolean) from public;
grant execute on function public.set_item_parcel(uuid, boolean) to authenticated;

-- ---------------------------------------------------------- create_bill
-- Same as 0019, plus the parcel money, so the printed bill and the total agree.
drop function if exists public.create_bill(uuid, public.payment_method, numeric, numeric, numeric, text, numeric, text);

create or replace function public.create_bill(
  p_order_id uuid,
  p_method public.payment_method,
  p_discount numeric default 0,
  p_tax_percent numeric default null,
  p_tendered numeric default null,
  p_txn_ref text default null,
  p_discount_percent numeric default null,
  p_discount_kind text default null
)
returns public.bills
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_subtotal numeric(10, 2);
  v_parcels int;
  v_parcel_total numeric(10, 2);
  v_parcel_unit numeric(10, 2);
  v_base numeric(10, 2);
  v_discount numeric(10, 2);
  v_discount_pct numeric(5, 2);
  v_discount_kind text := 'none';
  v_tax_pct numeric(5, 2);
  v_tax numeric(10, 2);
  v_total numeric(10, 2);
  v_tendered numeric(10, 2);
  v_change numeric(10, 2);
  v_items jsonb;
  v_table_label text;
  v_bill public.bills;
begin
  if not public.is_owner() then
    raise exception 'Only the owner can generate a bill' using errcode = '42501';
  end if;
  if p_method not in ('cash', 'upi', 'other') then
    raise exception 'Unsupported payment method';
  end if;

  -- lock the order: two devices cannot bill it twice
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if v_order.status = 'cancelled' then
    raise exception 'A cancelled order cannot be billed';
  end if;
  if v_order.status = 'completed' then
    raise exception 'This order is already paid';
  end if;
  if exists (select 1 from public.bills where order_id = p_order_id) then
    raise exception 'This order is already billed';
  end if;

  select coalesce(sum(price * quantity), 0) into v_subtotal
  from public.order_items where order_id = p_order_id;
  if v_subtotal <= 0 then
    raise exception 'This order has no items to bill';
  end if;

  select coalesce(sum(quantity) filter (where parcel), 0) into v_parcels
  from public.order_items where order_id = p_order_id;

  select coalesce(parcel_charge, 0) into v_parcel_unit
  from public.settings where id = 1;

  v_parcel_total := round(coalesce(v_parcel_unit, 0) * coalesce(v_parcels, 0), 2);
  v_base := v_subtotal + v_parcel_total;

  -- A percentage wins when one was typed; otherwise the rupee amount is used.
  if p_discount_percent is not null and p_discount_percent > 0 then
    if p_discount_percent > 100 then
      raise exception 'Invalid discount percentage';
    end if;
    v_discount_pct := round(p_discount_percent, 2);
    v_discount := round(v_base * v_discount_pct / 100.0, 2);
    v_discount_kind := 'percent';
  else
    v_discount := coalesce(p_discount, 0);
  end if;

  v_discount := greatest(least(v_discount, v_base), 0);
  if v_discount <= 0 then
    v_discount_pct := null;
    v_discount_kind := 'none';
  elsif v_discount_kind <> 'percent' then
    v_discount_kind := 'amount';
  end if;

  v_tax_pct := coalesce(p_tax_percent, public.default_tax_percent());
  if v_tax_pct < 0 or v_tax_pct > 100 then
    raise exception 'Invalid tax percentage';
  end if;

  v_tax := round((v_base - v_discount) * v_tax_pct / 100.0, 2);
  v_total := round(v_base - v_discount + v_tax, 2);

  v_tendered := coalesce(p_tendered, v_total);
  if v_tendered < v_total - 0.005 then
    raise exception 'Amount received is less than the bill total' using errcode = '22023';
  end if;
  v_change := round(v_tendered - v_total, 2);

  select label into v_table_label from public.cafe_tables where id = v_order.table_id;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'name', name, 'price', price, 'quantity', quantity,
             'note', note, 'status', status::text, 'parcel', parcel
           ) order by created_at
         ), '[]'::jsonb)
  into v_items
  from public.order_items where order_id = p_order_id;

  insert into public.bills (
    order_id, order_number, order_type, table_label, subtotal, parcel_charge, discount,
    discount_percent, discount_kind, tax_percent, tax_total, total,
    payment_method, items_snapshot, created_by
  )
  values (
    p_order_id, v_order.order_number, v_order.order_type, v_table_label, v_subtotal, v_parcel_total, v_discount,
    coalesce(v_discount_pct, 0), coalesce(v_discount_kind, 'none'), v_tax_pct, v_tax, v_total,
    p_method, v_items, auth.uid()
  )
  returning * into v_bill;

  insert into public.payments (order_id, bill_id, method, amount, tendered, change_due, txn_ref, confirmed_by)
  values (p_order_id, v_bill.id, p_method, v_total, v_tendered, v_change, nullif(trim(coalesce(p_txn_ref, '')), ''), auth.uid());

  update public.orders
  set subtotal = v_subtotal,
      parcel_charge = v_parcel_total,
      discount = v_discount,
      tax_percent = v_tax_pct,
      tax_total = v_tax,
      total = v_total,
      status = 'completed',
      version = v_order.version + 1,
      updated_at = now()
  where id = p_order_id;

  insert into public.order_status_history (order_id, from_status, to_status, changed_by, note)
  values (p_order_id, v_order.status, 'completed', auth.uid(), 'Billed #' || v_bill.bill_number::text);

  if v_order.table_id is not null then
    update public.cafe_tables t set status = 'available', updated_at = now()
    where t.id = v_order.table_id
      and not exists (
        select 1 from public.orders o
        where o.table_id = t.id and o.id <> p_order_id and o.status in ('new', 'confirmed', 'ready')
      );
  end if;

  perform public.log_audit('bill_created', 'bills', v_bill.id::text,
    jsonb_build_object('order_id', p_order_id, 'total', v_total, 'method', p_method,
                       'parcel', v_parcel_total,
                       'discount', v_discount, 'discount_kind', v_discount_kind,
                       'discount_percent', v_discount_pct,
                       'tendered', v_tendered, 'change_due', v_change));

  return v_bill;
end;
$$;

revoke execute on function public.create_bill(uuid, public.payment_method, numeric, numeric, numeric, text, numeric, text) from public;
grant execute on function public.create_bill(uuid, public.payment_method, numeric, numeric, numeric, text, numeric, text) to authenticated;

-- ------------------------------------------------------------ clean up
-- The old standalone "Parcel" menu line is no longer needed: the charge is
-- added by the database now. It is switched off (not deleted) so old bills
-- keep their history, and lines still sitting on open orders are taken off.
update public.menu_items
   set is_active = false,
       updated_at = now()
 where lower(btrim(name)) in ('parcel', 'parcel charge', 'packing', 'packing charge')
   and is_active;

delete from public.order_items oi
using public.menu_items m, public.orders o
where oi.menu_item_id = m.id
  and o.id = oi.order_id
  and o.status in ('new', 'confirmed', 'ready')
  and lower(btrim(m.name)) in ('parcel', 'parcel charge', 'packing', 'packing charge');

-- Bring every open order's total up to date with the new parcel rule.
do $$
declare
  r record;
begin
  for r in select id from public.orders where status in ('new', 'confirmed', 'ready') loop
    perform public.recalc_order_totals(r.id);
  end loop;
end $$;

-- Ask the API to reload its schema cache.
notify pgrst, 'reload schema';

-- ------------------------------------------------------------ check
select column_name, data_type
from information_schema.columns
where table_schema = 'public'
  and ((table_name = 'menu_items' and column_name in ('stock_qty', 'is_daily_snack'))
    or (table_name = 'settings' and column_name = 'parcel_charge')
    or (table_name = 'orders' and column_name = 'parcel_charge')
    or (table_name = 'bills' and column_name = 'parcel_charge'));
