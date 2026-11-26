-- ============================================================
-- JES Cafe - extra / added items never merge into an already-cooked line
-- Run this once in the Supabase SQL editor, after 0021. Safe to run again.
--
-- What was wrong
--   Editing an order that the kitchen had already accepted could add plates to
--   an existing line. That line was already ticked READY (or SERVED), so the
--   extra coffee instantly looked cooked/served too and the order could jump
--   to COMPLETED before the kitchen made it.
--
-- What this does
--   When an edit puts MORE plates on a line that is already ready or served,
--   the old plates stay on their own row with their own ticks and the extra
--   plates become a NEW order item row (pending, unserved). The order still
--   goes back to the kitchen for confirmation, exactly as before.
--
-- Nothing else changes: names, prices, quantities, totals, discounts, bills,
-- tables, notifications and every existing screen keep working as before.
-- ============================================================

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
  v_existing public.order_items;
  v_menu public.menu_items;
  v_new_type public.order_type;
  v_new_table int;
  v_keep uuid[] := '{}';
  v_id uuid;
  v_qty int;
  v_status_changed boolean := false;
  v_before jsonb := '[]'::jsonb;
  v_after jsonb := '[]'::jsonb;
  v_added jsonb := '[]'::jsonb;
  v_increased jsonb := '[]'::jsonb;
  v_decreased jsonb := '[]'::jsonb;
  v_removed jsonb := '[]'::jsonb;
  v_line jsonb;
  v_old_qty int;
  v_changes jsonb;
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

  -- The order as the kitchen saw it a moment ago.
  select coalesce(
           jsonb_agg(
             jsonb_build_object('id', oi.id, 'name', oi.name, 'quantity', oi.quantity)
             order by oi.created_at, oi.id
           ),
           '[]'::jsonb
         )
    into v_before
  from public.order_items oi
  where oi.order_id = p_order_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_id := nullif(v_item ->> 'id', '')::uuid;

    if v_id is not null and exists (select 1 from public.order_items where id = v_id and order_id = p_order_id) then
      select * into v_existing from public.order_items where id = v_id;
      v_qty := greatest(coalesce((v_item ->> 'quantity')::int, 1), 1);

      if v_qty > v_existing.quantity
         and (v_existing.status = 'ready' or coalesce(v_existing.served, false)) then
        -- The plates on this row are already cooked / served. Leave them alone
        -- and put the extra plates on a fresh row with their own ticks.
        insert into public.order_items (order_id, menu_item_id, name, price, quantity, note, status, served)
        values (
          p_order_id,
          v_existing.menu_item_id,
          v_existing.name,
          v_existing.price,
          v_qty - v_existing.quantity,
          nullif(trim(coalesce(v_item ->> 'note', '')), ''),
          'pending',
          false
        )
        returning id into v_id;

        v_keep := v_keep || v_existing.id || v_id;
      else
        -- existing line: keep its original name and price, only quantity/note change
        update public.order_items
        set quantity = v_qty,
            note = nullif(trim(coalesce(v_item ->> 'note', '')), ''),
            updated_at = now()
        where id = v_id;
        v_keep := v_keep || v_id;
      end if;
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

  -- The order as it is saved now.
  select coalesce(
           jsonb_agg(
             jsonb_build_object('id', oi.id, 'name', oi.name, 'quantity', oi.quantity)
             order by oi.created_at, oi.id
           ),
           '[]'::jsonb
         )
    into v_after
  from public.order_items oi
  where oi.order_id = p_order_id;

  -- New lines, and lines that now need more plates.
  for v_line in select * from jsonb_array_elements(v_after) loop
    if not exists (
      select 1 from jsonb_array_elements(v_before) b
      where (b ->> 'id')::uuid = (v_line ->> 'id')::uuid
    ) then
      v_added := v_added || jsonb_build_array(
        jsonb_build_object('name', v_line ->> 'name', 'quantity', (v_line ->> 'quantity')::int)
      );
    else
      select (b ->> 'quantity')::int
        into v_old_qty
      from jsonb_array_elements(v_before) b
      where (b ->> 'id')::uuid = (v_line ->> 'id')::uuid;

      if (v_line ->> 'quantity')::int > v_old_qty then
        v_increased := v_increased || jsonb_build_array(jsonb_build_object(
          'name', v_line ->> 'name',
          'quantity', (v_line ->> 'quantity')::int - v_old_qty,
          'now', (v_line ->> 'quantity')::int
        ));
      elsif (v_line ->> 'quantity')::int < v_old_qty then
        v_decreased := v_decreased || jsonb_build_array(jsonb_build_object(
          'name', v_line ->> 'name',
          'quantity', v_old_qty - (v_line ->> 'quantity')::int,
          'now', (v_line ->> 'quantity')::int
        ));
      end if;
    end if;
  end loop;

  -- Lines the kitchen should stop cooking.
  for v_line in select * from jsonb_array_elements(v_before) loop
    if not exists (
      select 1 from jsonb_array_elements(v_after) a
      where (a ->> 'id')::uuid = (v_line ->> 'id')::uuid
    ) then
      v_removed := v_removed || jsonb_build_array(
        jsonb_build_object('name', v_line ->> 'name', 'quantity', (v_line ->> 'quantity')::int)
      );
    end if;
  end loop;

  v_changes := jsonb_build_object(
    'at', now(),
    'version', v_order.version + 1,
    'by', (
      select coalesce(nullif(btrim(p.full_name), ''), 'Service staff')
      from public.profiles p
      where p.id = auth.uid()
    ),
    'added', v_added,
    'increased', v_increased,
    'decreased', v_decreased,
    'removed', v_removed
  );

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
      edit_changes = v_changes,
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

-- Ask the API to reload its schema cache.
notify pgrst, 'reload schema';

-- ------------------------------------------------------------ check
-- The function above is the new one, and an already-cooked line can now carry
-- extra plates on its own fresh row.
select p.proname as function, pg_get_function_identity_arguments(p.oid) as args
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'update_order';
