-- ============================================================
-- JES Cafe - each alert goes to the OTHER role only (run after 0008)
-- Run this once in the Supabase SQL editor. Safe to run again.
--
-- What was wrong
--   Every alert was addressed to a *list* of roles (owner + kitchen for a new
--   order, owner + service for "ready") and the database had no idea which
--   phone did the action. So the phone that submitted the order - or the
--   kitchen phone that pressed "Mark as ready" - could ring itself.
--
-- What this does
--   1. A new order rings ONLY phones saved for the kitchen role.
--   2. "Mark as ready" rings ONLY phones saved for the service role.
--   3. The phone that acted is written on the order (actor_device) and that
--      exact endpoint is always skipped, so no phone gets its own alert.
--   4. The owner account is no longer a recipient of either alert. The owner
--      still sees everything live on the boards and keeps the bell on their
--      own phone for the test alert.
-- ============================================================

-- Which phone created the order / pressed "Mark as ready". Used only to skip
-- that phone when the alert goes out.
alter table public.orders add column if not exists actor_device text;

-- ------------------------------------------------------------
-- create_order: same as before, but it now records the phone.
-- The old 5-argument version is dropped first, otherwise Postgres keeps both
-- functions side by side and Supabase cannot tell which one to call.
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
-- set_order_status: same as before, but it records the kitchen phone that
-- confirmed the order or marked it ready.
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
-- The database sender: exactly one role, and never the phone that acted.
-- ------------------------------------------------------------
create or replace function public.push_on_order_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event text;
  v_roles public.user_role[];
  v_url text;
  v_items text;
  v_items_json jsonb;
  v_where text;
  v_title text;
  v_body text;
  v_subs jsonb;
  v_claimed integer;
  v_queued boolean := false;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'new' then
      return null;
    end if;
    v_event := 'order_new';
    -- The other side only: service took the order, the kitchen cooks it.
    v_roles := array['kitchen']::public.user_role[];
    v_url := '/kitchen';
  elsif tg_op = 'UPDATE' then
    -- old.status is never null (the column is NOT NULL); never wrap it in
    -- coalesce with '' here: Postgres would try to cast '' to order_status and
    -- fail the whole order with 'invalid input value for enum order_status'.
    if new.status = 'cancelled' or old.status = 'ready' or new.status <> 'ready' then
      return null;
    end if;
    v_event := 'order_ready';
    -- The other side only: the kitchen cooked it, service carries it out.
    v_roles := array['service']::public.user_role[];
    v_url := '/staff/track';
  else
    return null;
  end if;

  select coalesce(string_agg(oi.quantity::text || 'x ' || oi.name, ', ' order by oi.created_at), 'Order')
    into v_items
  from public.order_items oi
  where oi.order_id = new.id;

  select coalesce(jsonb_agg(oi.quantity::text || 'x ' || oi.name order by oi.created_at), '[]'::jsonb)
    into v_items_json
  from public.order_items oi
  where oi.order_id = new.id;

  if new.order_type = 'takeaway' then
    v_where := 'TAKEAWAY';
  else
    select upper(btrim(coalesce(nullif(t.label, ''), 'Table')))
      into v_where
    from public.cafe_tables t
    where t.id = new.table_id;
    v_where := coalesce(v_where, 'TABLE');
    if v_where not like 'TABLE%' then
      v_where := 'TABLE ' || v_where;
    end if;
  end if;

  v_title := case
    when v_event = 'order_new' then 'New order · ' || v_where
    else 'Ready — waiting for service · ' || v_where
  end;

  v_body := v_items || ' · #' || lpad(new.order_number::text, 4, '0');

  if v_event = 'order_ready' then
    v_body := v_body || ' is ready to serve.';
  end if;

  -- Claim first: exactly one sender per order + event.
  insert into public.push_deliveries (order_id, event)
  values (new.id, v_event)
  on conflict do nothing;
  get diagnostics v_claimed = row_count;

  if v_claimed = 0 then
    return null; -- the app already rang the phones for this one
  end if;

  select coalesce(
           jsonb_agg(jsonb_build_object(
             'endpoint', s.endpoint,
             'p256dh', s.p256dh,
             'auth', s.auth
           )),
           '[]'::jsonb
         )
    into v_subs
  from public.push_subscriptions s
  where s.role = any (v_roles)
    -- never ring the phone that just did the action
    and (new.actor_device is null or coalesce(s.device_id, '') <> new.actor_device);

  if v_subs = '[]'::jsonb then
    -- Nobody has alerts on for that role: leave the claim in place so the app
    -- does not try again, and stop here.
    return null;
  end if;

  begin
    perform net.http_post(
      url := 'https://cafe-pos-u2nvjj.freebuff.site/api/push/send',
      body := jsonb_build_object(
        'subscriptions', v_subs,
        'payload', jsonb_build_object(
          'title', v_title,
          'body', v_body,
          'url', v_url,
          'tag', (case when v_event = 'order_new' then 'new-' else 'ready-' end) || new.id::text,
          'items', v_items_json
        )
      ),
      headers := jsonb_build_object('Content-Type', 'application/json'),
      timeout_milliseconds := 5000
    );
    v_queued := true;
  exception when others then
    v_queued := false;
  end;

  -- If the server could not send (pg_net missing or blocked), release the claim
  -- so the open app still rings the phones as before.
  if not v_queued then
    delete from public.push_deliveries d
    where d.order_id = new.id and d.event = v_event;
  end if;

  return null;
end;
$$;

-- ------------------------------------------------------------
-- The app-side sender (used when the database could not send): same rule.
-- ------------------------------------------------------------
create or replace function public.push_subscriptions_for_event(
  p_event text,
  p_device_id text default null
)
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
    v_roles := array['kitchen']::public.user_role[];
  elsif p_event = 'order_ready' then
    v_roles := array['service']::public.user_role[];
  else
    raise exception 'Unknown notification event';
  end if;

  return query
    select s.endpoint, s.p256dh, s.auth
    from public.push_subscriptions s
    where s.role = any (v_roles)
      and (
        case
          when p_device_id is null then s.user_id <> auth.uid()
          else coalesce(s.device_id, '') <> p_device_id
        end
      );
end;
$$;

revoke execute on function public.push_subscriptions_for_event(text, text) from public;
grant execute on function public.push_subscriptions_for_event(text, text) to authenticated;

-- ------------------------------------------------------------
-- Check the result.
-- ------------------------------------------------------------
select tgname as push_trigger
from pg_trigger
where tgrelid = 'public.orders'::regclass
  and not tgisinternal
  and tgname like 'push_%';

select coalesce(role::text, 'none') as role, count(*) as phones
from public.push_subscriptions
group by 1
order by 1;
