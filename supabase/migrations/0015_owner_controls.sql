-- ============================================================
-- JES Cafe - owner controls: mute staff alerts, deny staff access
-- Run this once in the Supabase SQL editor, after 0014. Safe to run again.
--
-- What it adds
--   1. A small table (role_controls) with one row per role. Two switches:
--        alerts_enabled - may this role's phones ring?
--        access_enabled - may this role use the app at all?
--   2. Both switches are read by the database before it sends any alert, so a
--      muted role is never rung - even when every app is closed.
--   3. The app reads the same table live, so the switch shows on every phone
--      within a second (access-denied screen, silent notifications).
--   4. Only the owner can change them. The owner row can never be switched
--      off here, so the owner always keeps their own access and alerts.
--
-- Role routing is unchanged:
--   new order / edited order -> kitchen (+ owner)
--   ready to serve           -> service (+ owner)
-- ============================================================

-- ------------------------------------------------------------ the switches
create table if not exists public.role_controls (
  role public.user_role primary key,
  alerts_enabled boolean not null default true,
  access_enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id)
);

insert into public.role_controls (role)
values ('owner'), ('service'), ('kitchen')
on conflict (role) do nothing;

alter table public.role_controls enable row level security;

-- Every signed-in phone must see the switches (guard screen, live sync).
drop policy if exists role_controls_select on public.role_controls;
create policy role_controls_select on public.role_controls
  for select to authenticated using (true);

-- Nobody writes the table directly: only the owner through the function below.
revoke all on public.role_controls from anon, authenticated;
grant select on public.role_controls to authenticated;

-- ------------------------------------------------------------ the owner switch
create or replace function public.set_role_controls(
  p_role public.user_role,
  p_alerts_enabled boolean,
  p_access_enabled boolean
)
returns public.role_controls
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.role_controls;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if public.current_role_name() <> 'owner' then
    raise exception 'Only the owner can change staff controls' using errcode = '42501';
  end if;
  if p_role = 'owner' then
    raise exception 'The owner keeps their own access and alerts';
  end if;

  insert into public.role_controls (role, alerts_enabled, access_enabled, updated_at, updated_by)
  values (
    p_role,
    coalesce(p_alerts_enabled, true),
    coalesce(p_access_enabled, true),
    now(),
    auth.uid()
  )
  on conflict (role) do update
    set alerts_enabled = excluded.alerts_enabled,
        access_enabled = excluded.access_enabled,
        updated_at = now(),
        updated_by = auth.uid()
  returning * into v_row;

  perform public.log_audit(
    'role_controls_changed',
    'role_controls',
    p_role::text,
    jsonb_build_object(
      'alerts_enabled', v_row.alerts_enabled,
      'access_enabled', v_row.access_enabled
    )
  );

  return v_row;
end;
$$;

revoke execute on function public.set_role_controls(public.user_role, boolean, boolean) from public;
grant execute on function public.set_role_controls(public.user_role, boolean, boolean) to authenticated;

-- ------------------------------------------------------------
-- The database sender: skips muted roles and denied roles.
-- Same as 0013 otherwise.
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
  left join public.role_controls rc on rc.role = s.role
  where s.role = any (v_roles)
    -- the owner switched this role's alerts off, or paused the role
    and coalesce(rc.alerts_enabled, true)
    and coalesce(rc.access_enabled, true)
    -- never ring the phone that just did the action
    and (new.actor_device is null or coalesce(s.device_id, '') <> new.actor_device);

  if v_subs = '[]'::jsonb then
    -- Nobody may be rung for that role: leave the claim in place so the app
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
-- The app-side sender: the same mute / deny rules.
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
    left join public.role_controls rc on rc.role = s.role
    where s.role = any (v_roles)
      and coalesce(rc.alerts_enabled, true)
      and coalesce(rc.access_enabled, true)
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

-- ------------------------------------------------------------ live sync
do $$
begin
  alter publication supabase_realtime add table public.role_controls;
exception when others then null; -- already published, or no publication on a plain Postgres
end $$;

-- ------------------------------------------------------------
-- Check the result.
-- ------------------------------------------------------------
select role::text as role, alerts_enabled, access_enabled
from public.role_controls
order by role;

select p.proname as function
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'set_role_controls';
