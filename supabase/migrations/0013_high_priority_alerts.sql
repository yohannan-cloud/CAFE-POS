-- ============================================================
-- JES Cafe - high-priority alerts on every phone (run after 0012)
-- Run this once in the Supabase SQL editor. Safe to run again.
--
-- What it does
--   1. The OWNER phone now rings for new orders, edited orders and "ready"
--      alerts, together with the kitchen / service phones. The phone that did
--      the action is still skipped, so nobody rings themselves.
--   2. Every alert the database sends (works with the app closed) is marked
--      high priority, so the phone shows it as a banner with sound.
--   3. Adds a small cleanup helper: old subscriptions that have not been
--      refreshed for weeks are forgotten, so alerts are never wasted on a
--      phone that no longer exists. Dead endpoints are already removed the
--      moment the push service says the phone is gone.
--
-- Role routing stays exactly as before:
--   new order / edited order -> kitchen (+ owner)
--   ready to serve           -> service (+ owner)
-- ============================================================

-- ------------------------------------------------------------
-- Who hears an alert (used when the database sends it)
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
    -- The other side, plus the owner who wants to see every order.
    v_roles := array['kitchen', 'owner']::public.user_role[];
    v_url := '/kitchen';
  elsif tg_op = 'UPDATE' then
    -- old.status is never null (the column is NOT NULL); never wrap it in
    -- coalesce with '' here: Postgres would try to cast '' to order_status and
    -- fail the whole order with 'invalid input value for enum order_status'.
    if new.status = 'cancelled' or old.status = 'ready' or new.status <> 'ready' then
      return null;
    end if;
    v_event := 'order_ready';
    v_roles := array['service', 'owner']::public.user_role[];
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
          'items', v_items_json,
          -- the phone must show this as a high-priority banner with sound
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
-- Who hears an alert (used when the open app sends it)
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
    v_roles := array['kitchen', 'owner']::public.user_role[];
  elsif p_event = 'order_ready' then
    v_roles := array['service', 'owner']::public.user_role[];
  elsif p_event = 'order_edit' then
    v_roles := array['kitchen', 'owner']::public.user_role[];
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
-- Cleanup: forget subscriptions this account has not refreshed in p_days.
-- Called by the app about once a day. Only its own rows are touched.
-- ------------------------------------------------------------
create or replace function public.push_prune_stale(p_days integer default 45)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  delete from public.push_subscriptions s
  where s.user_id = auth.uid()
    and s.updated_at < now() - make_interval(days => greatest(coalesce(p_days, 45), 7));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke execute on function public.push_prune_stale(integer) from public;
grant execute on function public.push_prune_stale(integer) to authenticated;

-- ------------------------------------------------------------
-- Check the result: which roles will ring for each event.
-- ------------------------------------------------------------
select e.event,
       case e.event
         when 'order_new' then 'kitchen + owner'
         when 'order_edit' then 'kitchen + owner'
         else 'service + owner'
       end as rings
from (values ('order_new'), ('order_edit'), ('order_ready')) as e(event);

select coalesce(role::text, 'none') as role, count(*) as phones
from public.push_subscriptions
group by 1
order by 1;
