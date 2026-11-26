-- ============================================================
-- 0018 - parcel items on dine-in orders + owner staff sign-in lock
-- Run once in Supabase -> SQL Editor. Safe to run again.
-- ============================================================

-- A single order line can be marked "parcel" (packed to take away) while the
-- rest of the dine-in order stays on the table.
alter table public.order_items
  add column if not exists parcel boolean not null default false;

comment on column public.order_items.parcel is
  'True when this line of a dine-in order is packed as a parcel for the guest.';

-- Owner switch: block all staff (service + kitchen) from signing in.
alter table public.settings
  add column if not exists staff_login_blocked boolean not null default false;

comment on column public.settings.staff_login_blocked is
  'When true only the owner can sign in; staff devices are signed out.';

-- ------------------------------------------------------------ parcel tick
create or replace function public.set_item_parcel(p_item_id uuid, p_parcel boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null
     or not exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Only signed-in staff can mark parcels';
  end if;

  update public.order_items oi
     set parcel = coalesce(p_parcel, false),
         updated_at = now()
   where oi.id = p_item_id
     and exists (
       select 1 from public.orders o
       where o.id = oi.order_id and o.status in ('new', 'confirmed', 'ready')
     );

  if not found then
    raise exception 'That item is no longer on an open order';
  end if;
end $$;

revoke execute on function public.set_item_parcel(uuid, boolean) from public;
grant execute on function public.set_item_parcel(uuid, boolean) to authenticated;

-- ------------------------------------------------- owner sign-in lock
create or replace function public.set_staff_login_blocked(p_blocked boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_blocked boolean := coalesce(p_blocked, false);
begin
  if not public.is_owner() then
    raise exception 'Only the owner can change staff sign-in' using errcode = '42501';
  end if;

  update public.settings
     set staff_login_blocked = v_blocked,
         updated_at = now()
   where id = 1;

  return v_blocked;
end $$;

revoke execute on function public.set_staff_login_blocked(boolean) from public;
grant execute on function public.set_staff_login_blocked(boolean) to authenticated;

-- Ask the API to reload its schema cache so the new function is found straight
-- away instead of showing "Could not find the function … in the schema cache".
notify pgrst, 'reload schema';
