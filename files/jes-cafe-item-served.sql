-- ============================================================
-- 0016 - item-level "served" ticks (Order track + Kitchen board)
-- Run once in Supabase -> SQL Editor before using the tick boxes.
-- ============================================================

alter table public.order_items
  add column if not exists served boolean not null default false;

alter table public.order_items
  add column if not exists served_at timestamptz;

create or replace function public.set_item_served(p_item_id uuid, p_served boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.order_items;
begin
  if auth.uid() is null
     or not exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Only signed-in staff can tick served items';
  end if;

  select * into v_item from public.order_items where id = p_item_id for update;
  if v_item.id is null then
    raise exception 'That item is no longer on the order';
  end if;

  update public.order_items
     set served = coalesce(p_served, false),
         served_at = case
           when coalesce(p_served, false) then coalesce(served_at, now())
           else null
         end,
         updated_at = now()
   where id = p_item_id;
end $$;

revoke execute on function public.set_item_served(uuid, boolean) from public;
grant execute on function public.set_item_served(uuid, boolean) to authenticated;
