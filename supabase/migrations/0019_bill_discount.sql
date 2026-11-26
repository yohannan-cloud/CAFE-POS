-- ============================================================
-- 0019 - discount typed as a percentage or a rupee amount
-- Run once in Supabase -> SQL Editor. Safe to run again.
-- ============================================================

-- The bill keeps the typed percentage so a reprint still says "10%" instead of
-- only the rupee amount. discount_kind is 'none', 'percent' or 'amount'.
alter table public.bills
  add column if not exists discount_percent numeric(5, 2) not null default 0;

alter table public.bills
  add column if not exists discount_kind text not null default 'none';

comment on column public.bills.discount_percent is
  'Percentage typed at billing time; 0 when the discount was a rupee amount.';
comment on column public.bills.discount_kind is
  'How the discount was entered: none, percent or amount.';

-- --------------------------------------------------------------- create_bill
-- Same function as before, plus two optional arguments. The old six-argument
-- version is removed so the API can never pick the wrong one.
drop function if exists public.create_bill(uuid, public.payment_method, numeric, numeric, numeric, text);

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

  -- A percentage wins when one was typed; otherwise the rupee amount is used.
  if p_discount_percent is not null and p_discount_percent > 0 then
    if p_discount_percent > 100 then
      raise exception 'Invalid discount percentage';
    end if;
    v_discount_pct := round(p_discount_percent, 2);
    v_discount := round(v_subtotal * v_discount_pct / 100.0, 2);
    v_discount_kind := 'percent';
  else
    v_discount := coalesce(p_discount, 0);
  end if;

  v_discount := greatest(least(v_discount, v_subtotal), 0);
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

  v_tax := round((v_subtotal - v_discount) * v_tax_pct / 100.0, 2);
  v_total := round(v_subtotal - v_discount + v_tax, 2);

  v_tendered := coalesce(p_tendered, v_total);
  if v_tendered < v_total - 0.005 then
    raise exception 'Amount received is less than the bill total';
  end if;
  v_change := round(v_tendered - v_total, 2);

  select label into v_table_label from public.cafe_tables where id = v_order.table_id;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'name', name, 'price', price, 'quantity', quantity,
             'note', note, 'status', status::text
           ) order by created_at
         ), '[]'::jsonb)
  into v_items
  from public.order_items where order_id = p_order_id;

  insert into public.bills (
    order_id, order_number, order_type, table_label, subtotal, discount,
    discount_percent, discount_kind, tax_percent, tax_total, total,
    payment_method, items_snapshot, created_by
  )
  values (
    p_order_id, v_order.order_number, v_order.order_type, v_table_label, v_subtotal, v_discount,
    coalesce(v_discount_pct, 0), coalesce(v_discount_kind, 'none'), v_tax_pct, v_tax, v_total,
    p_method, v_items, auth.uid()
  )
  returning * into v_bill;

  insert into public.payments (order_id, bill_id, method, amount, tendered, change_due, txn_ref, confirmed_by)
  values (p_order_id, v_bill.id, p_method, v_total, v_tendered, v_change, nullif(trim(coalesce(p_txn_ref, '')), ''), auth.uid());

  update public.orders
  set subtotal = v_subtotal,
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
                       'discount', v_discount, 'discount_kind', v_discount_kind,
                       'discount_percent', v_discount_pct,
                       'tendered', v_tendered, 'change_due', v_change));

  return v_bill;
end;
$$;

revoke execute on function public.create_bill(uuid, public.payment_method, numeric, numeric, numeric, text, numeric, text) from public;
grant execute on function public.create_bill(uuid, public.payment_method, numeric, numeric, numeric, text, numeric, text) to authenticated;

-- Ask the API to reload its schema cache so the new arguments are found straight
-- away instead of showing "Could not find the function … in the schema cache".
notify pgrst, 'reload schema';
