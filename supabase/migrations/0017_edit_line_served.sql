-- ============================================================
-- 0017 - separate "served" tick on each edited (extra) line
-- Run once in Supabase -> SQL Editor before using the ticks
-- inside "Edited - what changed".
-- ============================================================

create or replace function public.set_edit_line_served(
  p_order_id uuid,
  p_bucket text,
  p_index int,
  p_served boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_changes jsonb;
  v_line jsonb;
  v_served boolean := coalesce(p_served, false);
begin
  if auth.uid() is null
     or not exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception 'Only signed-in staff can tick served items';
  end if;

  if p_bucket not in ('added', 'increased') then
    raise exception 'Only added or increased items can be ticked';
  end if;

  select edit_changes into v_changes
  from public.orders where id = p_order_id for update;

  if v_changes is null then
    raise exception 'This order has no edited items';
  end if;

  v_line := v_changes -> p_bucket -> p_index;
  if v_line is null then
    raise exception 'That edited item is no longer on the order';
  end if;

  v_changes := jsonb_set(
    v_changes,
    array[p_bucket, p_index::text, 'served'],
    to_jsonb(v_served),
    true
  );

  v_changes := jsonb_set(
    v_changes,
    array[p_bucket, p_index::text, 'served_at'],
    case
      when v_served then coalesce(v_line -> 'served_at', to_jsonb(now()))
      else 'null'::jsonb
    end,
    true
  );

  -- Keep the order's own timestamp untouched: this is only a serving tick.
  update public.orders
     set edit_changes = v_changes
   where id = p_order_id;
end $$;

revoke execute on function public.set_edit_line_served(uuid, text, int, boolean) from public;
grant execute on function public.set_edit_line_served(uuid, text, int, boolean) to authenticated;
