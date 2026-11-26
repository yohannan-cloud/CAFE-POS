-- ============================================================
-- JES Cafe - replace the menu with the exact items below
-- Run this once in the Supabase SQL editor. Safe to run again.
--
-- What this does
--   1. Removes every existing menu item and category.
--   2. Adds only the JES Cafe categories and items listed here.
--
-- About old orders
--   Past order history keeps the item name and price that was on the bill.
--   Removing a menu item only clears its link to the old menu row; it does not
--   change or delete any past order.
--
-- About the 4 items that show two prices on the menu
--   The current menu has one price per item, so each of these is added as two
--   choices (Regular / Large) with the two prices you gave:
--     - Zinger Chicken Loaded Fries: 150 / 210
--     - BBQ Loaded fries: 180 / 240
--     - Periperi Loaded fries: 170 / 230
--     - Zinger Burger: 130 / 170
-- ============================================================

begin;

-- 1) Remove existing menu rows.
--    order_items.menu_item_id becomes NULL automatically (the bill snapshot
--    keeps the name and price), so old orders are not affected.
delete from public.menu_items;
delete from public.menu_categories;

-- 2) Add categories in menu order.
insert into public.menu_categories (name, sort_order, is_active) values
  ('TEA',          1,  true),
  ('COFFEE',       2,  true),
  ('LIME',         3,  true),
  ('FRESH JUICE',  4,  true),
  ('MOJITO',       5,  true),
  ('SHAKES',       6,  true),
  ('FALOODA',      7,  true),
  ('STARTERS',     8,  true),
  ('TOAST',        9,  true),
  ('ROLLS',        10, true),
  ('LOADED FRIES', 11, true),
  ('BURGERS',      12, true),
  ('CLUB',         13, true),
  ('MOMOS',        14, true),
  ('CHICKEN',      15, true),
  ('PASTA',        16, true),
  ('NOODLES',      17, true),
  ('FRIED RICE',   18, true);

-- 3) Add menu items.
insert into public.menu_items (category_id, name, price, is_active, is_sold_out, sort_order)
select c.id, v.name, v.price, true, false, v.sort_order
from (
  values
    -- TEA
    ('TEA', 'Normal Tea', 15, 1),
    ('TEA', 'Badam Tea', 25, 2),
    ('TEA', 'Mint Tea', 13, 3),
    ('TEA', 'Lemon Tea', 18, 4),
    ('TEA', 'Black Tea', 12, 5),
    ('TEA', 'Masala Tea', 30, 6),
    ('TEA', 'Boost Tea', 30, 7),
    ('TEA', 'Horlicks Tea', 30, 8),
    ('TEA', 'Ginger Tea', 15, 9),
    ('TEA', 'Chocolate Tea', 30, 10),

    -- COFFEE
    ('COFFEE', 'Normal Coffee', 20, 1),
    ('COFFEE', 'Bru Coffee', 23, 2),
    ('COFFEE', 'Black Coffee', 12, 3),
    ('COFFEE', 'Bru Kattan', 15, 4),
    ('COFFEE', 'Herbal Coffee', 16, 5),
    ('COFFEE', 'Cold coffee with ice', 120, 6),

    -- LIME
    ('LIME', 'Fresh Lime', 30, 1),
    ('LIME', 'Soda Lime', 25, 2),
    ('LIME', 'Normal Lime', 20, 3),
    ('LIME', 'Grape Lime', 40, 4),
    ('LIME', 'Pineapple Lime', 40, 5),
    ('LIME', 'Green Apple Lime', 40, 6),
    ('LIME', 'Lichi Lime', 40, 7),
    ('LIME', 'Mint Lime', 40, 8),
    ('LIME', 'Ginger Lime', 40, 9),

    -- FRESH JUICE
    ('FRESH JUICE', 'Watermelon', 50, 1),
    ('FRESH JUICE', 'Pineapple', 70, 2),
    ('FRESH JUICE', 'Orange', 70, 3),
    ('FRESH JUICE', 'Grape Juice', 70, 4),
    ('FRESH JUICE', 'Avocado', 120, 5),
    ('FRESH JUICE', 'Mixed Fruit', 100, 6),
    ('FRESH JUICE', 'Mango', 70, 7),

    -- MOJITO
    ('MOJITO', 'Passion Fruit', 80, 1),
    ('MOJITO', 'Green Apple', 80, 2),
    ('MOJITO', 'Verybery Mojito', 90, 3),
    ('MOJITO', 'Kiwi', 80, 4),
    ('MOJITO', 'Virgin Mojito', 60, 5),
    ('MOJITO', 'Butterscotch', 80, 6),
    ('MOJITO', 'Mint', 80, 7),

    -- SHAKES (Fruit Shake intentionally not included)
    ('SHAKES', 'Oreo Shake', 120, 1),
    ('SHAKES', 'KitKat Shake', 120, 2),
    ('SHAKES', 'Chocolate', 90, 3),
    ('SHAKES', 'Mango', 90, 4),
    ('SHAKES', 'Peanut', 100, 5),
    ('SHAKES', 'Pista', 90, 6),
    ('SHAKES', 'Sharja', 90, 7),
    ('SHAKES', 'Avocado', 160, 8),
    ('SHAKES', 'Nuts', 110, 9),
    ('SHAKES', 'Strawberry', 100, 10),

    -- FALOODA
    ('FALOODA', 'Regular Falooda', 120, 1),
    ('FALOODA', 'Mango Falooda', 140, 2),
    ('FALOODA', 'Chocolate Falooda', 140, 3),
    ('FALOODA', 'Royal Falooda', 170, 4),

    -- STARTERS
    ('STARTERS', 'French Fries (M)', 80, 1),
    ('STARTERS', 'French Fries (L)', 110, 2),
    ('STARTERS', 'Peri Peri Fries', 90, 3),
    ('STARTERS', 'Chicken Nuggets (6 pcs)', 120, 4),
    ('STARTERS', 'Periperi French fries (L)', 120, 5),

    -- TOAST
    ('TOAST', 'Banana Honey Toast', 60, 1),

    -- ROLLS
    ('ROLLS', 'Zinger Roll', 150, 1),
    ('ROLLS', 'Veg Roll', 120, 2),
    ('ROLLS', 'Classic Roll', 130, 3),
    ('ROLLS', 'Grilled Chicken Roll', 170, 4),

    -- LOADED FRIES (two prices shown on menu -> Regular / Large)
    ('LOADED FRIES', 'Zinger Chicken Loaded Fries (Regular)', 150, 1),
    ('LOADED FRIES', 'Zinger Chicken Loaded Fries (Large)', 210, 2),
    ('LOADED FRIES', 'BBQ Loaded fries (Regular)', 180, 3),
    ('LOADED FRIES', 'BBQ Loaded fries (Large)', 240, 4),
    ('LOADED FRIES', 'Periperi Loaded fries (Regular)', 170, 5),
    ('LOADED FRIES', 'Periperi Loaded fries (Large)', 230, 6),

    -- BURGERS (Zinger Burger has two prices shown on menu -> Regular / Large)
    ('BURGERS', 'Zinger Burger (Regular)', 130, 1),
    ('BURGERS', 'Zinger Burger (Large)', 170, 2),
    ('BURGERS', 'Cheesy Burger', 160, 3),
    ('BURGERS', 'Full Load Burger', 230, 4),
    ('BURGERS', 'Veg Burger', 80, 5),

    -- CLUB
    ('CLUB', 'Zinger Club', 180, 1),
    ('CLUB', 'Veg Club', 150, 2),
    ('CLUB', 'Classic Club', 160, 3),

    -- MOMOS
    ('MOMOS', 'Chicken Momos (Fried)', 90, 1),
    ('MOMOS', 'Veg Momos (Fried)', 85, 2),
    ('MOMOS', 'Chicken Momos (Steam)', 80, 3),
    ('MOMOS', 'Veg Momos (Steam)', 70, 4),
    ('MOMOS', 'BBQ Chicken Momos', 130, 5),
    ('MOMOS', 'BBQ Veg Momos', 120, 6),
    ('MOMOS', 'Schezwan Chicken Momos', 120, 7),
    ('MOMOS', 'Schezwan Veg Momos', 110, 8),
    ('MOMOS', 'Peri Peri Chicken Momos', 110, 9),
    ('MOMOS', 'Peri Peri Veg Momos', 100, 10),

    -- CHICKEN
    ('CHICKEN', 'Chicken Strips (6 pcs)', 180, 1),
    ('CHICKEN', 'Chicken Burj', 250, 2),
    ('CHICKEN', 'Creamy Popcorn Chicken', 150, 3),
    ('CHICKEN', 'Popcorn chicken', 120, 4),

    -- PASTA
    ('PASTA', 'Penne Alfredo Pasta', 280, 1),

    -- NOODLES
    ('NOODLES', 'Chicken Noodles', 160, 1),
    ('NOODLES', 'Egg Noodles', 150, 2),
    ('NOODLES', 'Veg Noodles', 140, 3),
    ('NOODLES', 'Schezwan Chicken Noodles', 190, 4),
    ('NOODLES', 'Schezwan Egg Noodles', 180, 5),

    -- FRIED RICE
    ('FRIED RICE', 'Fried Rice Chicken', 170, 1),
    ('FRIED RICE', 'Fried Rice Egg', 160, 2),
    ('FRIED RICE', 'Fried Rice Veg', 150, 3),
    ('FRIED RICE', 'Schezwan Chicken Fried Rice', 200, 4),
    ('FRIED RICE', 'Schezwan Egg Fried Rice', 190, 5)
) as v(category_name, name, price, sort_order)
join public.menu_categories c on c.name = v.category_name;

commit;

-- Check the result: every category with its item count.
select c.sort_order, c.name as category, count(m.id) as items
from public.menu_categories c
left join public.menu_items m on m.category_id = c.id
group by c.sort_order, c.name
order by c.sort_order;

-- Full menu list to confirm names and prices.
select c.name as category, m.sort_order, m.name, m.price
from public.menu_items m
join public.menu_categories c on c.id = m.category_id
order by c.sort_order, m.sort_order, m.name;
