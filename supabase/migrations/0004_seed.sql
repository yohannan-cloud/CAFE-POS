-- ============================================================
-- Cafe POS - starter data
-- A starter menu and the cafe details so the app is usable on first login.
-- (The 15 dining tables live in 0001_schema.sql.)
-- Edit all of this from the Admin Panel afterwards.
-- No sample orders, bills or payments are created.
-- ============================================================

insert into public.menu_categories (name, sort_order) values
  ('Hot Beverages', 1),
  ('Cold Beverages', 2),
  ('Starters', 3),
  ('Main Course', 4),
  ('Desserts', 5)
on conflict (name) do nothing;

with c as (select id, name from public.menu_categories)
insert into public.menu_items (category_id, name, price, sort_order)
select c.id, v.name, v.price, v.sort_order
from (values
  ('Hot Beverages', 'Coffee', 60.00, 1),
  ('Hot Beverages', 'Filter Coffee', 55.00, 2),
  ('Hot Beverages', 'Masala Tea', 40.00, 3),
  ('Hot Beverages', 'Green Tea', 45.00, 4),
  ('Cold Beverages', 'Cold Coffee', 90.00, 1),
  ('Cold Beverages', 'Fresh Lime Soda', 60.00, 2),
  ('Cold Beverages', 'Iced Tea', 70.00, 3),
  ('Starters', 'French Fries', 110.00, 1),
  ('Starters', 'Veg Nuggets', 130.00, 2),
  ('Starters', 'Paneer Tikka', 180.00, 3),
  ('Main Course', 'Pasta', 120.00, 1),
  ('Main Course', 'Noodles', 80.00, 2),
  ('Main Course', 'Veg Sandwich', 100.00, 3),
  ('Main Course', 'Margherita Pizza', 220.00, 4),
  ('Main Course', 'Veg Burger', 140.00, 5),
  ('Desserts', 'Chocolate Brownie', 120.00, 1),
  ('Desserts', 'Ice Cream', 80.00, 2)
) as v(category, name, price, sort_order)
join c on c.name = v.category
where not exists (select 1 from public.menu_items m where m.name = v.name);

-- Cafe details shown on receipts (edit in Admin Panel -> Settings)
update public.settings
set cafe_name = 'My Cafe',
    address = 'Main Road, Your City',
    phone = '',
    tax_percent = 0,
    receipt_footer = 'Thank you, visit again!'
where id = 1;
