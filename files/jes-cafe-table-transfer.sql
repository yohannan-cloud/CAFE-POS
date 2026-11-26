-- ============================================================
-- JES Cafe - move an order to another table + kitchen takes orders
-- Run this once in the Supabase SQL editor, after 0009. Safe to run again.
--
-- What this does
--   1. change_order_table(order, new table): moves an open dine-in order to
--      another table, frees the old table, occupies the new one, and keeps the
--      kitchen status, items and bill exactly as they were.
--   2. Kitchen staff are allowed to take / edit orders, so the "Service menu"
--      switch in the kitchen screen really works.
--
-- No alert is sent by a table move: the kitchen ticket simply shows the new
-- table number on every screen through the live database channel.
-- ============================================================

-- ------------------------------------------------------------
-- Who may take or edit an order (service, owner, and kitchen when it steps
-- over to the service screen to take an order).
-- ------------------------------------------------------------
create or replace function public.can_take_orders()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_role_name() in ('owner', 'service', 'kitchen');
$$;

-- ------------------------------------------------------------
-- create_order: same as 0009 (records the phone), now open to the kitchen too.
-- ------------------------------------------------------------
drop function if exists public.create_order(uuid, public.order_type, int, jsonb, text);
drop function if exists public.create_order(uuid, public.order_type, int, jsonb, text, text);

create function public.create_order(
  p_client_token uuid,
  p_order_type public.order_type,
  p_table_id int,
  p_items jsonb,
  p_note text default null,
  p_device_id text default null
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
  if not public.can_take_orders() then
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

  insert into public.orders (client_token, order_type, table_id, note, created_by, tax_percent, actor_device)
  values (
    p_client_token,
    p_order_type,
    case when p_order_type = 'takeaway' then null else p_table_id end,
    nullif(trim(coalesce(p_note, '')), ''),
    auth.uid(),
    public.default_tax_percent(),
    nullif(btrim(coalesce(p_device_id, '')), '')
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

revoke execute on function public.create_order(uuid, public.order_type, int, jsonb, text, text) from public;
grant execute on function public.create_order(uuid, public.order_type, int, jsonb, text, text) to authenticated;

-- ------------------------------------------------------------
-- update_order: unchanged logic, now open to the kitchen too as well.
-- ------------------------------------------------------------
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
  if not public.can_take_orders() then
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

revoke execute on function public.update_order(uuid, int, jsonb, text, int, public.order_type) from public;
grant execute on function public.update_order(uuid, int, jsonb, text, int, public.order_type) to authenticated;

-- ------------------------------------------------------------
-- change_order_table: move an open order to another table.
--
--   - the order, its items, its kitchen status and its total stay untouched
--   - the old table becomes free (unless another open order is still on it)
--   - the new table becomes occupied
--   - the kitchen ticket shows the new table number everywhere, live
--
-- Nothing is sent back to "new": the kitchen does not have to confirm again
-- just because the guests moved tables.
-- ------------------------------------------------------------
create or replace function public.change_order_table(
  p_order_id uuid,
  p_table_id int,
  p_expected_version int default null
)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_old_table int;
  v_old_label text;
  v_new_label text;
begin
  if not public.can_take_orders() then
    raise exception 'You are not allowed to move orders' using errcode = '42501';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if v_order.status in ('completed', 'cancelled') then
    raise exception 'This order is closed and cannot be moved';
  end if;
  if v_order.order_type = 'takeaway' then
    raise exception 'This is a takeaway order - it has no table. Use Edit to seat it at a table.';
  end if;
  if p_expected_version is not null and p_expected_version <> v_order.version then
    raise exception 'ORDER_CHANGED: someone else changed this order. Reload and try again.' using errcode = '40001';
  end if;

  select label into v_new_label from public.cafe_tables where id = p_table_id;
  if v_new_label is null then
    raise exception 'That table does not exist';
  end if;

  v_old_table := v_order.table_id;
  if v_old_table = p_table_id then
    return v_order; -- already there
  end if;

  if exists (
    select 1 from public.orders o
    where o.table_id = p_table_id
      and o.id <> p_order_id
      and o.status in ('new', 'confirmed', 'ready')
  ) then
    raise exception 'That table already has an open order. Choose a free table.';
  end if;

  select label into v_old_label from public.cafe_tables where id = v_old_table;

  update public.orders
  set table_id = p_table_id,
      version = v_order.version + 1,
      updated_at = now()
  where id = p_order_id;

  -- free the table the guests just left (only if nothing else is open there)
  if v_old_table is not null then
    update public.cafe_tables t
    set status = 'available', updated_at = now()
    where t.id = v_old_table
      and not exists (
        select 1 from public.orders o
        where o.table_id = t.id and o.id <> p_order_id and o.status in ('new', 'confirmed', 'ready')
      );
  end if;

  update public.cafe_tables set status = 'occupied', updated_at = now() where id = p_table_id;

  insert into public.order_status_history (order_id, from_status, to_status, changed_by, note)
  values (p_order_id, v_order.status, v_order.status, auth.uid(),
          'Table changed from ' || coalesce(v_old_label, '—') || ' to ' || v_new_label);

  perform public.log_audit('order_table_changed', 'orders', p_order_id::text,
    jsonb_build_object('order_number', v_order.order_number,
                       'from_table', v_old_table, 'to_table', p_table_id));

  select * into v_order from public.orders where id = p_order_id;
  return v_order;
end;
$$;

revoke execute on function public.change_order_table(uuid, int, int) from public;
grant execute on function public.change_order_table(uuid, int, int) to authenticated;

-- ------------------------------------------------------------
-- Check the result.
-- ------------------------------------------------------------
select p.proname as function, pg_get_function_identity_arguments(p.oid) as args
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('create_order', 'update_order', 'change_order_table', 'can_take_orders')
order by p.proname;
