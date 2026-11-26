-- ============================================================
-- Cafe POS - Row Level Security
-- The anon key ships in the browser, so every table is locked down
-- here. Staff can read the data they need; all writes to orders,
-- bills and payments happen through the security-definer functions
-- in 0002, which re-check the caller's role.
-- ============================================================

alter table public.profiles enable row level security;
alter table public.settings enable row level security;
alter table public.menu_categories enable row level security;
alter table public.menu_items enable row level security;
alter table public.cafe_tables enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_status_history enable row level security;
alter table public.item_status_history enable row level security;
alter table public.bills enable row level security;
alter table public.payments enable row level security;
alter table public.expenses enable row level security;
alter table public.audit_logs enable row level security;

-- ---------- profiles ----------
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_owner());

drop policy if exists profiles_owner_update on public.profiles;
create policy profiles_owner_update on public.profiles
  for update to authenticated
  using (public.is_owner())
  with check (public.is_owner());

-- ---------- settings ----------
drop policy if exists settings_select on public.settings;
create policy settings_select on public.settings
  for select to authenticated
  using (true);

drop policy if exists settings_owner_update on public.settings;
create policy settings_owner_update on public.settings
  for update to authenticated
  using (public.is_owner())
  with check (public.is_owner());

-- ---------- menu: everyone reads, owner writes ----------
drop policy if exists menu_categories_select on public.menu_categories;
create policy menu_categories_select on public.menu_categories
  for select to authenticated using (true);

drop policy if exists menu_categories_owner_write on public.menu_categories;
create policy menu_categories_owner_write on public.menu_categories
  for all to authenticated
  using (public.is_owner())
  with check (public.is_owner());

drop policy if exists menu_items_select on public.menu_items;
create policy menu_items_select on public.menu_items
  for select to authenticated using (true);

drop policy if exists menu_items_owner_write on public.menu_items;
create policy menu_items_owner_write on public.menu_items
  for all to authenticated
  using (public.is_owner())
  with check (public.is_owner());

-- ---------- tables: everyone reads, owner writes ----------
drop policy if exists cafe_tables_select on public.cafe_tables;
create policy cafe_tables_select on public.cafe_tables
  for select to authenticated using (true);

drop policy if exists cafe_tables_owner_write on public.cafe_tables;
create policy cafe_tables_owner_write on public.cafe_tables
  for all to authenticated
  using (public.is_owner())
  with check (public.is_owner());

-- ---------- orders: read for staff, writes only via functions ----------
drop policy if exists orders_select on public.orders;
create policy orders_select on public.orders
  for select to authenticated using (true);

drop policy if exists order_items_select on public.order_items;
create policy order_items_select on public.order_items
  for select to authenticated using (true);

drop policy if exists order_status_history_select on public.order_status_history;
create policy order_status_history_select on public.order_status_history
  for select to authenticated using (true);

drop policy if exists item_status_history_select on public.item_status_history;
create policy item_status_history_select on public.item_status_history
  for select to authenticated using (true);

-- ---------- money: owner only ----------
drop policy if exists bills_select on public.bills;
create policy bills_select on public.bills
  for select to authenticated using (public.is_owner());

drop policy if exists payments_select on public.payments;
create policy payments_select on public.payments
  for select to authenticated using (public.is_owner());

drop policy if exists expenses_owner_all on public.expenses;
create policy expenses_owner_all on public.expenses
  for all to authenticated
  using (public.is_owner())
  with check (public.is_owner());

drop policy if exists audit_logs_owner_select on public.audit_logs;
create policy audit_logs_owner_select on public.audit_logs
  for select to authenticated using (public.is_owner());

-- ============================================================
-- Table privileges
-- RLS decides which ROWS a person may see. These grants decide whether the
-- signed-in role may touch the table at all, and Postgres checks them first.
-- Without them every query fails with "permission denied for table ...".
-- Only `authenticated` gets anything; the public anon role gets nothing.
-- ============================================================
grant usage on schema public to authenticated;

-- read-only for staff (writes happen through the functions in 0002)
grant select on all tables in schema public to authenticated;

-- direct writes from the app, further limited by the RLS policies above
grant update on public.profiles to authenticated;
grant update on public.settings to authenticated;
grant insert, update, delete on public.menu_categories to authenticated;
grant insert, update, delete on public.menu_items to authenticated;
grant insert, update, delete on public.expenses to authenticated;

-- ============================================================
-- Realtime: push order changes to every device
-- ============================================================
do $$
begin
  alter publication supabase_realtime add table public.orders;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.order_items;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.cafe_tables;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.menu_items;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.menu_categories;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.bills;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.payments;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.expenses;
exception when duplicate_object then null;
end $$;

-- full row data in change events (needed for realtime payloads)
alter table public.orders replica identity full;
alter table public.order_items replica identity full;

-- ============================================================
-- Storage bucket for menu photos
-- ============================================================
insert into storage.buckets (id, name, public)
values ('menu-images', 'menu-images', true)
on conflict (id) do nothing;

drop policy if exists menu_images_read on storage.objects;
create policy menu_images_read on storage.objects
  for select using (bucket_id = 'menu-images');

drop policy if exists menu_images_owner_insert on storage.objects;
create policy menu_images_owner_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'menu-images' and public.is_owner());

drop policy if exists menu_images_owner_update on storage.objects;
create policy menu_images_owner_update on storage.objects
  for update to authenticated
  using (bucket_id = 'menu-images' and public.is_owner());

drop policy if exists menu_images_owner_delete on storage.objects;
create policy menu_images_owner_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'menu-images' and public.is_owner());
