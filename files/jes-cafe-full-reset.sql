-- ============================================================
-- JES Cafe POS - FULL DATA RESET (start again from Order #1)
--
-- Run this ONCE in Supabase -> SQL Editor (paste all of it, press Run).
-- It deletes every order, bill, payment, expense and history row, and
-- restarts order and bill numbering so the next order is #0001.
--
-- NOT touched: staff logins and roles, menu items & prices, tables,
-- cafe settings, and the phones already subscribed to notifications.
-- ============================================================

begin;

-- 1. Orders, their items, status history, bills and payments.
truncate table
  public.payments,
  public.bills,
  public.order_items,
  public.order_status_history,
  public.item_status_history,
  public.orders
restart identity cascade;

-- 2. Accounting: expenses, old audit trail, old push delivery receipts.
truncate table
  public.expenses,
  public.audit_logs,
  public.push_deliveries
restart identity cascade;

-- 3. Order and bill numbering start again from 1.
alter table public.orders alter column order_number restart with 1;
alter table public.bills alter column bill_number restart with 1;

-- 4. Every table is free again, and "today" starts now (no manual reset marker).
update public.cafe_tables set status = 'available';

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'settings' and column_name = 'day_started_at'
  ) then
    update public.settings set day_started_at = null;
  end if;
end $$;

commit;

-- 5. Check: everything should read 0, and the next order number should be 1.
select
  (select count(*) from public.orders)               as orders_left,
  (select count(*) from public.order_items)          as order_items_left,
  (select count(*) from public.bills)                as bills_left,
  (select count(*) from public.payments)             as payments_left,
  (select count(*) from public.expenses)             as expenses_left,
  (select count(*) from public.audit_logs)           as audit_rows_left,
  (select last_value from public.orders_order_number_seq) as order_seq_last_value,
  (select is_called from public.orders_order_number_seq)  as order_seq_used;
