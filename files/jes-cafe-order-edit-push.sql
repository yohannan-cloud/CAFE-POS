-- ============================================================
-- JES Cafe - "Order updated" alerts for the kitchen (run after 0011)
-- Run this once in the Supabase SQL editor. Safe to run again.
--
-- What it does
--   Adds one new alert type, "order_edit". When service staff change an
--   existing order (add items, remove items, change quantities, edit a note)
--   the app rings the phones saved for the KITCHEN role, with the title
--   "Order updated - table X" and the edited lines.
--
--   The service phone that made the edit is skipped, exactly like the other
--   alerts. New-order and "ready" alerts keep their own rules.
--
--   Only who receives an alert changes here - no order, bill or total is
--   touched.
-- ============================================================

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
  elsif p_event = 'order_edit' then
    -- an edited order goes back to the kitchen, so the kitchen is rung again
    v_roles := array['kitchen']::public.user_role[];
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
-- Check the result: one row, three event names accepted.
-- ------------------------------------------------------------
select 'order_edit'::text as event,
       count(*) as kitchen_phones
from public.push_subscriptions
where role = 'kitchen';
