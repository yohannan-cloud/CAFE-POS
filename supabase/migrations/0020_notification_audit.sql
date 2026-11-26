-- ============================================================
-- 0020 - "Order completed" alert to the owner when every item is served
-- Run once in Supabase -> SQL Editor. Safe to run again.
--
-- What was missing
--   The kitchen heard new / edited orders and service heard "ready", but
--   neither the owner nor the app was told when service finished the last
--   item on a table. The dashboard updated on screen, yet no banner or phone
--   push announced it.
--
-- What this does
--   After a line is ticked SERVED, if that was the last unserved line on an
--   open order, the owner's phones are rung once: "Order completed - TABLE X".
--   Nothing about the order, items, totals, bills or statuses is changed.
-- ============================================================

-- ------------------------------------------------- one push per order
create or replace function public.push_on_order_served()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_all integer;
  v_served integer;
  v_where text;
  v_items jsonb;
  v_subs jsonb;
  v_claimed integer;
  v_queued boolean := false;
begin
  if new.served is not true or coalesce(old.served, false) is true then
    return null;
  end if;

  select * into v_order from public.orders where id = new.order_id;
  if not found or v_order.status not in ('new', 'confirmed', 'ready') then
    return null;
  end if;

  select count(*), count(*) filter (where served)
    into v_all, v_served
  from public.order_items
  where order_id = new.order_id;

  if v_all = 0 or v_served < v_all then
    return null;
  end if;

  -- Claim first: exactly one sender per order.
  insert into public.push_deliveries (order_id, event)
  values (new.order_id, 'order_served')
  on conflict do nothing;
  get diagnostics v_claimed = row_count;
  if v_claimed = 0 then
    return null;
  end if;

  if v_order.order_type = 'takeaway' then
    v_where := 'TAKEAWAY';
  else
    select upper(btrim(coalesce(nullif(t.label, ''), 'Table')))
      into v_where
    from public.cafe_tables t
    where t.id = v_order.table_id;
    v_where := coalesce(v_where, 'TABLE');
    if v_where not like 'TABLE%' then
      v_where := 'TABLE ' || v_where;
    end if;
  end if;

  select coalesce(jsonb_agg(oi.quantity::text || 'x ' || oi.name order by oi.created_at), '[]'::jsonb)
    into v_items
  from public.order_items oi
  where oi.order_id = new.order_id;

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
  where s.role = 'owner';

  if v_subs = '[]'::jsonb then
    return null;
  end if;

  begin
    perform net.http_post(
      url := 'https://cafe-pos-u2nvjj.freebuff.site/api/push/send',
      body := jsonb_build_object(
        'subscriptions', v_subs,
        'payload', jsonb_build_object(
          'title', 'Order completed · ' || v_where,
          'body', 'All items served · #' || lpad(v_order.order_number::text, 4, '0') || ' — ready to bill.',
          'url', '/owner',
          'tag', 'served-' || new.order_id::text,
          'items', v_items,
          'urgency', 'high',
          'requireInteraction', true,
          'renotify', true,
          'silent', false
        )
      ),
      headers := jsonb_build_object('Content-Type', 'application/json'),
      timeout_milliseconds := 5000
    );
    v_queued := true;
  exception when others then
    v_queued := false;
  end;

  -- If the server could not send, release the claim so the open app still
  -- shows its own banner for this order.
  if not v_queued then
    delete from public.push_deliveries d
    where d.order_id = new.order_id and d.event = 'order_served';
  end if;

  return null;
end;
$$;

drop trigger if exists push_after_item_served on public.order_items;
create trigger push_after_item_served
after update of served on public.order_items
for each row
when (new.served is true and coalesce(old.served, false) is false)
execute function public.push_on_order_served();

-- ------------------------------------------------- app-sent event name
-- Keeps the open-app sender able to ask for the same audience if it ever needs
-- to; the trigger above is the normal sender.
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
    v_roles := array['kitchen', 'owner']::public.user_role[];
  elsif p_event = 'order_ready' then
    v_roles := array['service', 'owner']::public.user_role[];
  elsif p_event = 'order_edit' then
    v_roles := array['kitchen', 'owner']::public.user_role[];
  elsif p_event = 'order_served' then
    v_roles := array['owner']::public.user_role[];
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

-- Ask the API to reload its schema cache.
notify pgrst, 'reload schema';

-- ------------------------------------------------------------ check
select 'order_served'::text as event, 'owner'::text as rings;
