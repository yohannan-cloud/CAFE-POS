-- ============================================================
-- Cafe POS - schema
-- Run this first in the Supabase SQL editor (or `supabase db push`).
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- enums ----------
do $$ begin
  create type public.user_role as enum ('owner', 'service', 'kitchen');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.order_type as enum ('dine_in', 'takeaway');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.order_status as enum ('new', 'confirmed', 'ready', 'completed', 'cancelled');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.item_status as enum ('pending', 'ready');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.table_status as enum ('available', 'occupied');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.payment_method as enum ('cash', 'upi', 'other');
exception when duplicate_object then null; end $$;

-- ---------- profiles (one row per auth user) ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default 'Staff',
  role public.user_role not null default 'service',
  created_at timestamptz not null default now()
);

-- ---------- settings (single row) ----------
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  cafe_name text not null default 'My Cafe',
  address text not null default '',
  phone text not null default '',
  tax_percent numeric(5, 2) not null default 0 check (tax_percent >= 0 and tax_percent <= 100),
  bill_prefix text not null default 'B',
  receipt_footer text not null default 'Thank you, visit again!',
  updated_at timestamptz not null default now()
);

insert into public.settings (id) values (1)
on conflict (id) do nothing;

-- ---------- menu ----------
create table if not exists public.menu_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.menu_categories (id) on delete restrict,
  name text not null,
  price numeric(10, 2) not null check (price >= 0),
  image_url text,
  is_active boolean not null default true,
  is_sold_out boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists menu_items_category_idx on public.menu_items (category_id);
create index if not exists menu_items_active_idx on public.menu_items (is_active);

-- ---------- tables ----------
create table if not exists public.cafe_tables (
  id int primary key check (id between 1 and 99),
  label text not null unique,
  status public.table_status not null default 'available',
  updated_at timestamptz not null default now()
);

insert into public.cafe_tables (id, label)
select g, 'Table ' || lpad(g::text, 2, '0')
from generate_series(1, 15) g
on conflict (id) do nothing;

-- ---------- orders ----------
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number bigint generated always as identity unique,
  -- idempotency key from the device: a retried submit can never create a duplicate order
  client_token uuid not null unique,
  order_type public.order_type not null default 'dine_in',
  table_id int references public.cafe_tables (id),
  status public.order_status not null default 'new',
  note text,
  subtotal numeric(10, 2) not null default 0,
  discount numeric(10, 2) not null default 0,
  tax_percent numeric(5, 2) not null default 0,
  tax_total numeric(10, 2) not null default 0,
  total numeric(10, 2) not null default 0,
  -- optimistic concurrency: every successful edit increments this
  version int not null default 1,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles (id),
  cancel_reason text,
  constraint order_table_required check (order_type = 'takeaway' or table_id is not null)
);

create index if not exists orders_status_idx on public.orders (status);
create index if not exists orders_created_at_idx on public.orders (created_at desc);
create index if not exists orders_table_idx on public.orders (table_id);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  menu_item_id uuid references public.menu_items (id) on delete set null,
  -- name & price are copied at order time: later menu edits never change this order
  name text not null,
  price numeric(10, 2) not null check (price >= 0),
  quantity int not null check (quantity > 0),
  note text,
  status public.item_status not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists order_items_order_idx on public.order_items (order_id);

-- ---------- history ----------
create table if not exists public.order_status_history (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  from_status public.order_status,
  to_status public.order_status not null,
  changed_by uuid references public.profiles (id),
  note text,
  created_at timestamptz not null default now()
);

create index if not exists order_status_history_order_idx on public.order_status_history (order_id);

create table if not exists public.item_status_history (
  id bigint generated always as identity primary key,
  order_item_id uuid not null references public.order_items (id) on delete cascade,
  from_status public.item_status,
  to_status public.item_status not null,
  changed_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create index if not exists item_status_history_item_idx on public.item_status_history (order_item_id);

-- ---------- bills (immutable receipt record) ----------
create table if not exists public.bills (
  id uuid primary key default gen_random_uuid(),
  bill_number bigint generated always as identity unique,
  order_id uuid not null unique references public.orders (id),
  order_number bigint not null,
  order_type public.order_type not null,
  table_label text,
  subtotal numeric(10, 2) not null,
  discount numeric(10, 2) not null default 0,
  tax_percent numeric(5, 2) not null default 0,
  tax_total numeric(10, 2) not null default 0,
  total numeric(10, 2) not null check (total >= 0),
  payment_method public.payment_method not null,
  items_snapshot jsonb not null default '[]'::jsonb,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create index if not exists bills_created_at_idx on public.bills (created_at desc);

-- ---------- payments ----------
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  bill_id uuid references public.bills (id),
  method public.payment_method not null,
  amount numeric(10, 2) not null check (amount >= 0),
  tendered numeric(10, 2) check (tendered is null or tendered >= 0),
  change_due numeric(10, 2),
  txn_ref text,
  confirmed_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create index if not exists payments_created_at_idx on public.payments (created_at desc);
create index if not exists payments_order_idx on public.payments (order_id);

-- ---------- expenses ----------
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('ingredients', 'electricity', 'rent', 'salary', 'other')),
  amount numeric(10, 2) not null check (amount > 0),
  note text,
  spent_on date not null default current_date,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create index if not exists expenses_spent_on_idx on public.expenses (spent_on desc);

-- ---------- audit log ----------
create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  actor uuid references public.profiles (id),
  actor_role text,
  action text not null,
  entity text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_logs_created_at_idx on public.audit_logs (created_at desc);

-- ---------- new auth user -> profile ----------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
begin
  -- Bootstrap: the very first account has to be an owner, otherwise nobody
  -- could ever reach the owner screens or grant roles to the rest of the staff.
  v_role := case
    when not exists (select 1 from public.profiles where role = 'owner')
      then 'owner'::public.user_role
    when new.raw_user_meta_data ->> 'role' in ('owner', 'service', 'kitchen')
      then (new.raw_user_meta_data ->> 'role')::public.user_role
    else 'service'::public.user_role
  end;

  insert into public.profiles (id, full_name, role)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), split_part(coalesce(new.email, 'staff'), '@', 1)),
    v_role
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
