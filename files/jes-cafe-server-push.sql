-- ============================================================
-- JES Cafe - alerts sent by the database itself (run after 0007)
-- Run this once in the Supabase SQL editor. Safe to run again.
--
-- Why: until now a phone only rang because another phone's open tab asked for
-- the alert. If that tab was closed, asleep or on a weak network right after
-- "Submit order", nothing was sent. This trigger makes the database push the
-- alert the moment the order is saved, so the kitchen phone rings even when
-- every app is closed.
-- ============================================================

-- pg_net lets the database make an HTTPS call. Supabase ships it; this block
-- tries both usual locations and never fails the script if it is unavailable
-- (the browser still sends in that case).
do $$
begin
  begin
    create extension if not exists pg_net with schema extensions;
  exception when others then
    begin
      create extension if not exists pg_net;
    exception when others then
      null;
    end;
  end;
end$$;

-- One row per order + event that has already been pushed, so the database and
-- the browser never both ring the same phones for the same order.
create table if not exists public.push_deliveries (
  order_id uuid not null,
  event text not null,
  created_at timestamptz not null default now(),
  primary key (order_id, event)
);

alter table public.push_deliveries enable row level security;
revoke all on public.push_deliveries from anon, authenticated;

-- ------------------------------------------------------------
-- Sends "new order" when an order is saved and "ready" when the kitchen
-- marks it ready. Items are read from the saved order, so the pop-up always
-- shows the real lines ("2x Coffee, 1x Masala Chai").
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
    v_roles := array['owner', 'kitchen']::public.user_role[];
    v_url := '/kitchen';
  elsif tg_op = 'UPDATE' then
    -- old.status is never null (the column is NOT NULL); never wrap it in
    -- coalesce with '' here: Postgres would try to cast '' to order_status and
    -- fail the whole order with 'invalid input value for enum order_status'.
    if new.status = 'cancelled' or old.status = 'ready' or new.status <> 'ready' then
      return null;
    end if;
    v_event := 'order_ready';
    v_roles := array['owner', 'service']::public.user_role[];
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

  v_body := case
    when v_event = 'order_new' then v_items || ' · ' || '#'
    else v_items || ' · #'
  end || lpad(new.order_number::text, 4, '0');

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
  where s.role = any (v_roles);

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

-- DEFERRABLE INITIALLY DEFERRED matters: the app writes the order row first and
-- its items a moment later, so a normal trigger would push an empty item list.
-- Deferred runs at commit, when the whole order (items included) is saved.
drop trigger if exists push_after_order_insert on public.orders;
create constraint trigger push_after_order_insert
after insert on public.orders
deferrable initially deferred
for each row execute function public.push_on_order_event();

drop trigger if exists push_after_order_ready on public.orders;
create constraint trigger push_after_order_ready
after update on public.orders
deferrable initially deferred
for each row execute function public.push_on_order_event();

-- ------------------------------------------------------------
-- The app calls this before sending, so it only sends when the database did
-- not already push that order. Returns true when the app owns this delivery.
-- ------------------------------------------------------------
drop function if exists public.push_claim(uuid, text, integer);

drop function if exists public.push_claim(uuid, text);
create function public.push_claim(p_order_id uuid, p_event text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claimed integer;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  -- Keep the log small: older rows are only needed for a short while.
  delete from public.push_deliveries d
  where d.created_at < now() - interval '2 days';

  insert into public.push_deliveries (order_id, event)
  values (p_order_id, p_event)
  on conflict do nothing;
  get diagnostics v_claimed = row_count;

  return v_claimed > 0;
end;
$$;

revoke execute on function public.push_claim(uuid, text) from public;
grant execute on function public.push_claim(uuid, text) to authenticated;

-- ------------------------------------------------------------
-- Check the result: these three lines must return rows/true.
-- ------------------------------------------------------------
select tgname as push_trigger
from pg_trigger
where tgrelid = 'public.orders'::regclass
  and not tgisinternal
  and tgname like 'push_%';

select count(*) as phones_registered, count(*) filter (where role = 'kitchen') as kitchen_phones,
       count(*) filter (where role = 'service') as service_phones
from public.push_subscriptions;
