-- ============================================================
-- Cafe POS - transactional RPC functions
-- All writes to orders / bills / payments go through these so the
-- server (never the browser) decides prices, totals and permissions.
-- ============================================================

-- ---------- helpers ----------
create or replace function public.current_role_name()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select role::text from public.profiles where id = auth.uid()), 'anon');
$$;

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_role_name() = 'owner';
$$;

create or replace function public.is_service_or_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_role_name() in ('owner', 'service');
$$;

create or replace function public.default_tax_percent()
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select tax_percent from public.settings where id = 1), 0);
$$;

create or replace function public.log_audit(
  p_action text,
  p_entity text,
  p_entity_id text,
  p_details jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.audit_logs (actor, actor_role, action, entity, entity_id, details)
  values (auth.uid(), public.current_role_name(), p_action, p_entity, p_entity_id, coalesce(p_details, '{}'::jsonb));
$$;

create or replace function public.recalc_order_totals(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_subtotal numeric(10, 2);
  v_discount numeric(10, 2);
  v_tax_pct numeric(5, 2);
  v_tax numeric(10, 2);
begin
  select coalesce(sum(price * quantity), 0) into v_subtotal
  from public.order_items where order_id = p_order_id;

  select discount, tax_percent into v_discount, v_tax_pct
  from public.orders where id = p_order_id;

  v_discount := greatest(least(coalesce(v_discount, 0), v_subtotal), 0);
  v_tax := round((v_subtotal - v_discount) * coalesce(v_tax_pct, 0) / 100.0, 2);

  update public.orders
  set subtotal = v_subtotal,
      discount = v_discount,
      tax_total = v_tax,
      total = round(v_subtotal - v_discount + v_tax, 2),
      updated_at = now()
  where id = p_order_id;
end;
$$;

-- ---------- profile ----------
create or replace function public.update_my_profile(p_full_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  update public.profiles
  set full_name = coalesce(nullif(trim(p_full_name), ''), full_name)
  where id = auth.uid();
end;
$$;

create or replace function public.set_user_role(p_user_id uuid, p_role public.user_role)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_owner() then
    raise exception 'Only the owner can change roles' using errcode = '42501';
  end if;
  perform 1 from public.profiles where id = p_user_id;
  if not found then
    raise exception 'User not found';
  end if;
  update public.profiles set role = p_role where id = p_user_id;
  perform public.log_audit('role_changed', 'profiles', p_user_id::text, jsonb_build_object('role', p_role));
end;
$$;

create or replace function public.admin_list_users()
returns table (id uuid, email text, full_name text, role text, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, u.email::text, p.full_name, p.role::text, p.created_at
  from public.profiles p
  join auth.users u on u.id = p.id
  where public.is_owner()
  order by p.created_at;
$$;

-- ---------- orders ----------
create or replace function public.create_order(
  p_client_token uuid,
  p_order_type public.order_type,
  p_table_id int,
  p_items jsonb,
  p_note text default null
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_item jsonb;
  v_menu public.menu_items;
  v_qty int;
begin
  if not public.is_service_or_owner() then
    raise exception 'You are not allowed to take orders' using errcode = '42501';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'An order needs at least one item';
  end if;

  if p_order_type = 'dine_in' and p_table_id is null then
    raise exception 'Choose a table for a dine-in order';
  end if;

  -- idempotent: the same client token always maps to the same order
  select * into v_order from public.orders where client_token = p_client_token;
  if found then
    return v_order;
  end if;

  insert into public.orders (client_token, order_type, table_id, note, created_by, tax_percent)
  values (
    p_client_token,
    p_order_type,
    case when p_order_type = 'takeaway' then null else p_table_id end,
    nullif(trim(coalesce(p_note, '')), ''),
    auth.uid(),
    public.default_tax_percent()
  )
  returning * into v_order;

  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_menu from public.menu_items where id = (v_item ->> 'menu_item_id')::uuid;
    if not found then
      raise exception 'Menu item % does not exist', coalesce(v_item ->> 'menu_item_id', '?');
    end if;
    if not v_menu.is_active then
      raise exception '% is not available right now', v_menu.name;
    end if;
    if v_menu.is_sold_out then
      raise exception '% is sold out', v_menu.name;
    end if;

    v_qty := greatest(coalesce((v_item ->> 'quantity')::int, 1), 1);

    insert into public.order_items (order_id, menu_item_id, name, price, quantity, note)
    values (
      v_order.id,
      v_menu.id,
      v_menu.name,
      v_menu.price, -- server price, never the browser's price
      v_qty,
      nullif(trim(coalesce(v_item ->> 'note', '')), '')
    );
  end loop;

  perform public.recalc_order_totals(v_order.id);

  if v_order.table_id is not null then
    update public.cafe_tables set status = 'occupied', updated_at = now() where id = v_order.table_id;
  end if;

  insert into public.order_status_history (order_id, from_status, to_status, changed_by)
  values (v_order.id, null, 'new', auth.uid());

  perform public.log_audit('order_created', 'orders', v_order.id::text,
    jsonb_build_object('order_number', v_order.order_number, 'table_id', v_order.table_id));

  select * into v_order from public.orders where id = v_order.id;
  return v_order;
end;
$$;

create or replace function public.update_order(
  p_order_id uuid,
  p_expected_version int,
  p_items jsonb,
  p_note text default null,
  p_table_id int default null,
  p_order_type public.order_type default null
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_item jsonb;
  v_menu public.menu_items;
  v_new_type public.order_type;
  v_new_table int;
  v_keep uuid[] := '{}';
  v_id uuid;
  v_qty int;
  v_status_changed boolean := false;
begin
  if not public.is_service_or_owner() then
    raise exception 'You are not allowed to edit orders' using errcode = '42501';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if v_order.status in ('completed', 'cancelled') then
    raise exception 'This order is closed and can no longer be edited';
  end if;
  if p_expected_version is not null and p_expected_version <> v_order.version then
    raise exception 'ORDER_CHANGED: someone else modified this order. Reload and try again.' using errcode = '40001';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'An order needs at least one item';
  end if;

  v_new_type := coalesce(p_order_type, v_order.order_type);
  v_new_table := case when v_new_type = 'takeaway' then null else coalesce(p_table_id, v_order.table_id) end;
  if v_new_type = 'dine_in' and v_new_table is null then
    raise exception 'Choose a table for a dine-in order';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_id := nullif(v_item ->> 'id', '')::uuid;

    if v_id is not null and exists (select 1 from public.order_items where id = v_id and order_id = p_order_id) then
      -- existing line: keep its original name and price, only quantity/note change
      update public.order_items
      set quantity = greatest(coalesce((v_item ->> 'quantity')::int, 1), 1),
          note = nullif(trim(coalesce(v_item ->> 'note', '')), ''),
          updated_at = now()
      where id = v_id;
      v_keep := v_keep || v_id;
    else
      select * into v_menu from public.menu_items where id = (v_item ->> 'menu_item_id')::uuid;
      if not found then
        raise exception 'Menu item % does not exist', coalesce(v_item ->> 'menu_item_id', '?');
      end if;
      if v_menu.is_sold_out then
        raise exception '% is sold out', v_menu.name;
      end if;

      v_qty := greatest(coalesce((v_item ->> 'quantity')::int, 1), 1);

      insert into public.order_items (order_id, menu_item_id, name, price, quantity, note)
      values (p_order_id, v_menu.id, v_menu.name, v_menu.price, v_qty,
              nullif(trim(coalesce(v_item ->> 'note', '')), ''))
      returning id into v_id;

      v_keep := v_keep || v_id;
    end if;
  end loop;

  delete from public.order_items
  where order_id = p_order_id and not (id = any (v_keep));

  -- a table that is being freed
  if v_order.table_id is not null and v_order.table_id is distinct from v_new_table then
    update public.cafe_tables t set status = 'available', updated_at = now()
    where t.id = v_order.table_id
      and not exists (
        select 1 from public.orders o
        where o.table_id = t.id and o.id <> p_order_id and o.status in ('new', 'confirmed', 'ready')
      );
  end if;

  if v_new_table is not null then
    update public.cafe_tables set status = 'occupied', updated_at = now() where id = v_new_table;
  end if;

  -- an edited order goes back to the kitchen as NEW unless it has not been confirmed yet
  v_status_changed := v_order.status <> 'new';

  update public.orders
  set order_type = v_new_type,
      table_id = v_new_table,
      note = nullif(trim(coalesce(p_note, '')), ''),
      status = 'new',
      version = v_order.version + 1,
      updated_at = now()
  where id = p_order_id;

  if v_status_changed then
    insert into public.order_status_history (order_id, from_status, to_status, changed_by, note)
    values (p_order_id, v_order.status, 'new', auth.uid(), 'Order modified - needs kitchen confirmation');
  end if;

  perform public.recalc_order_totals(p_order_id);

  perform public.log_audit('order_updated', 'orders', p_order_id::text,
    jsonb_build_object('version', v_order.version + 1, 'items', jsonb_array_length(p_items)));

  select * into v_order from public.orders where id = p_order_id;
  return v_order;
end;
$$;

create or replace function public.set_order_status(p_order_id uuid, p_status public.order_status)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
begin
  if public.current_role_name() not in ('owner', 'kitchen') then
    raise exception 'Only the kitchen or the owner can move an order along' using errcode = '42501';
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
  set status = p_status, version = v_order.version + 1, updated_at = now()
  where id = p_order_id;

  insert into public.order_status_history (order_id, from_status, to_status, changed_by)
  values (p_order_id, v_order.status, p_status, auth.uid());

  perform public.log_audit('order_' || p_status::text, 'orders', p_order_id::text, '{}'::jsonb);

  select * into v_order from public.orders where id = p_order_id;
  return v_order;
end;
$$;

create or replace function public.set_item_status(p_item_id uuid, p_status public.item_status)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.order_items;
begin
  if public.current_role_name() not in ('owner', 'kitchen') then
    raise exception 'Only the kitchen or the owner can update items' using errcode = '42501';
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

create or replace function public.cancel_order(p_order_id uuid, p_reason text)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
begin
  if not public.is_owner() and public.current_role_name() <> 'service' then
    raise exception 'You are not allowed to cancel orders' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'A cancellation reason is required';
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
      cancel_reason = trim(p_reason),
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
  values (p_order_id, v_order.status, 'cancelled', auth.uid(), trim(p_reason));

  perform public.log_audit('order_cancelled', 'orders', p_order_id::text,
    jsonb_build_object('reason', trim(p_reason), 'order_number', v_order.order_number));

  select * into v_order from public.orders where id = p_order_id;
  return v_order;
end;
$$;

-- ---------- billing (single transaction) ----------
create or replace function public.create_bill(
  p_order_id uuid,
  p_method public.payment_method,
  p_discount numeric default 0,
  p_tax_percent numeric default null,
  p_tendered numeric default null,
  p_txn_ref text default null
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

  v_discount := greatest(least(coalesce(p_discount, 0), v_subtotal), 0);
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
    tax_percent, tax_total, total, payment_method, items_snapshot, created_by
  )
  values (
    p_order_id, v_order.order_number, v_order.order_type, v_table_label, v_subtotal, v_discount,
    v_tax_pct, v_tax, v_total, p_method, v_items, auth.uid()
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
                       'tendered', v_tendered, 'change_due', v_change));

  return v_bill;
end;
$$;

-- ---------- table management ----------
create or replace function public.set_table_status(p_table_id int, p_status public.table_status)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_owner() then
    raise exception 'Only the owner can change table status' using errcode = '42501';
  end if;
  update public.cafe_tables set status = p_status, updated_at = now() where id = p_table_id;
  perform public.log_audit('table_status_changed', 'cafe_tables', p_table_id::text, jsonb_build_object('status', p_status));
end;
$$;

-- ---------- grants ----------
revoke execute on function public.create_order(uuid, public.order_type, int, jsonb, text) from public;
revoke execute on function public.update_order(uuid, int, jsonb, text, int, public.order_type) from public;
revoke execute on function public.set_order_status(uuid, public.order_status) from public;
revoke execute on function public.set_item_status(uuid, public.item_status) from public;
revoke execute on function public.cancel_order(uuid, text) from public;
revoke execute on function public.create_bill(uuid, public.payment_method, numeric, numeric, numeric, text) from public;
revoke execute on function public.set_table_status(int, public.table_status) from public;
revoke execute on function public.update_my_profile(text) from public;
revoke execute on function public.set_user_role(uuid, public.user_role) from public;
revoke execute on function public.admin_list_users() from public;

grant execute on function public.create_order(uuid, public.order_type, int, jsonb, text) to authenticated;
grant execute on function public.update_order(uuid, int, jsonb, text, int, public.order_type) to authenticated;
grant execute on function public.set_order_status(uuid, public.order_status) to authenticated;
grant execute on function public.set_item_status(uuid, public.item_status) to authenticated;
grant execute on function public.cancel_order(uuid, text) to authenticated;
grant execute on function public.create_bill(uuid, public.payment_method, numeric, numeric, numeric, text) to authenticated;
grant execute on function public.set_table_status(int, public.table_status) to authenticated;
grant execute on function public.update_my_profile(text) to authenticated;
grant execute on function public.set_user_role(uuid, public.user_role) to authenticated;
grant execute on function public.admin_list_users() to authenticated;
