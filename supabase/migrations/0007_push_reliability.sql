-- ============================================================
-- JES Cafe - reliable phone notifications (run after 0006)
-- Run this once in the Supabase SQL editor. Safe to run again.
-- ============================================================

-- Each phone/computer gets its own id, so the device that sent an order is
-- skipped while every other kitchen/service phone still rings - even when
-- several phones share the same login.
alter table public.push_subscriptions
  add column if not exists device_id text;

create index if not exists push_subscriptions_device_idx
  on public.push_subscriptions (device_id);

create index if not exists push_subscriptions_role_idx
  on public.push_subscriptions (role);

-- Which devices should hear an event. Roles are decided here, never by the app.
-- The sending device is skipped by id (p_device_id), not by account, so a phone
-- that shares a login with another phone still gets alerted.
drop function if exists public.push_subscriptions_for_event(text);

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
    v_roles := array['owner', 'kitchen']::public.user_role[];
  elsif p_event = 'order_ready' then
    v_roles := array['owner', 'service']::public.user_role[];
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

-- The push service tells us when a phone no longer accepts alerts (the app was
-- uninstalled, the browser cleared its data, the key rotated). Forget those
-- rows so the next alert is not wasted on a dead device.
create or replace function public.push_drop_dead(p_endpoints text[])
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

  if p_endpoints is null or array_length(p_endpoints, 1) is null then
    return 0;
  end if;

  delete from public.push_subscriptions s where s.endpoint = any (p_endpoints);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke execute on function public.push_drop_dead(text[]) from public;
grant execute on function public.push_drop_dead(text[]) to authenticated;

-- Handy check after running this: which phones are registered, for which role.
create or replace function public.push_my_devices()
returns table (device_id text, role public.user_role, updated_at timestamptz)
language sql
security definer
set search_path = public
as $$
  select s.device_id, s.role, s.updated_at
  from public.push_subscriptions s
  where s.user_id = auth.uid()
  order by s.updated_at desc;
$$;

revoke execute on function public.push_my_devices() from public;
grant execute on function public.push_my_devices() to authenticated;
