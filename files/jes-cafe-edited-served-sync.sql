-- ============================================================
-- 0021 - carry old "edited line served" ticks onto the real items
-- Run once in Supabase -> SQL Editor. Safe to run again.
--
-- Why
--   Before this update the "Edited - what changed" boxes saved their tick in
--   orders.edit_changes only, while the real order_items row (the one every
--   count uses) stayed unserved. That is why an order could show every line
--   served and still say "Pending 1/3".
--
-- What this does
--   For OPEN orders, any added line that was already ticked served marks its
--   matching order item served - exactly what ticking that box does now.
--   Nothing else changes: no statuses, totals, bills or history.
-- ============================================================

update public.order_items oi
   set served = true,
       served_at = coalesce(oi.served_at, now()),
       updated_at = now()
 where oi.served = false
   and exists (
     select 1
     from public.orders o
     cross join lateral jsonb_array_elements(
       coalesce(o.edit_changes -> 'added', '[]'::jsonb)
     ) line
     where o.id = oi.order_id
       and o.status in ('new', 'confirmed', 'ready')
       and lower(btrim(oi.name)) = lower(btrim(line ->> 'name'))
       and lower(coalesce(line ->> 'served', 'false')) = 'true'
   );

-- Check: open orders that still have lines to serve.
select o.order_number,
       count(*) filter (where oi.served) as served,
       count(*) as total
from public.orders o
join public.order_items oi on oi.order_id = o.id
where o.status in ('new', 'confirmed', 'ready')
group by o.order_number
order by o.order_number desc
limit 10;
