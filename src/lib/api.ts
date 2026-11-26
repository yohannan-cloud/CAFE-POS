import { supabase } from './supabase'
import type {
  Bill,
  CafeTable,
  Expense,
  MenuCategory,
  MenuItem,
  MenuStock,
  OrderItemInput,
  OrderStatus,
  OrderChanges,
  OrderType,
  OrderWithItems,
  Payment,
  PaymentMethod,
  Profile,
  Role,
  RoleControls,
  Settings,
  StaffAccount
} from './types'
import { deviceId } from './push'
import { parseOrderChanges } from './orderChanges'
import { msg } from './utils'

type Row = Record<string, unknown>
const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v))
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v))
const obj = (v: unknown): Row => (v && typeof v === 'object' ? (v as Row) : {})

function mapOrder(row: Row): OrderWithItems {
  const items = Array.isArray(row.order_items) ? (row.order_items as Row[]) : []
  const table = obj(row.cafe_tables)
  return {
    id: str(row.id),
    order_number: num(row.order_number),
    order_type: row.order_type as OrderType,
    table_id: row.table_id === null || row.table_id === undefined ? null : Number(row.table_id),
    table_label: table.label ? String(table.label) : null,
    status: row.status as OrderStatus,
    note: row.note === null || row.note === undefined ? null : String(row.note),
    subtotal: num(row.subtotal),
    parcel_charge: num(row.parcel_charge),
    discount: num(row.discount),
    tax_percent: num(row.tax_percent),
    tax_total: num(row.tax_total),
    total: num(row.total),
    version: num(row.version),
    created_by: row.created_by === null || row.created_by === undefined ? null : String(row.created_by),
    created_at: str(row.created_at),
    updated_at: str(row.updated_at),
    cancelled_at: row.cancelled_at ? String(row.cancelled_at) : null,
    cancel_reason: row.cancel_reason ? String(row.cancel_reason) : null,
    edit_changes: parseOrderChanges(row.edit_changes),
    order_items: items
      .map(i => ({
        id: str(i.id),
        order_id: str(i.order_id),
        menu_item_id: i.menu_item_id ? String(i.menu_item_id) : null,
        name: str(i.name),
        price: num(i.price),
        quantity: num(i.quantity),
        note: i.note ? String(i.note) : null,
        status: (i.status === 'ready' ? 'ready' : 'pending') as 'ready' | 'pending',
        served: i.served === true,
        served_at: i.served_at ? String(i.served_at) : null,
        parcel: i.parcel === true,
        created_at: str(i.created_at)
      }))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
  }
}

function mapBill(row: Row): Bill {
  const snapshot = Array.isArray(row.items_snapshot) ? (row.items_snapshot as Row[]) : []
  return {
    id: str(row.id),
    bill_number: num(row.bill_number),
    order_id: str(row.order_id),
    order_number: num(row.order_number),
    order_type: row.order_type as OrderType,
    table_label: row.table_label ? String(row.table_label) : null,
    subtotal: num(row.subtotal),
    parcel_charge: num(row.parcel_charge),
    discount: num(row.discount),
    discount_kind:
      row.discount_kind === 'percent' || row.discount_kind === 'amount'
        ? row.discount_kind
        : num(row.discount) > 0
          ? 'amount'
          : 'none',
    discount_percent: num(row.discount_percent),
    tax_percent: num(row.tax_percent),
    tax_total: num(row.tax_total),
    total: num(row.total),
    payment_method: row.payment_method as PaymentMethod,
    items_snapshot: snapshot.map(s => ({
      name: str(s.name),
      price: num(s.price),
      quantity: num(s.quantity),
      note: s.note ? String(s.note) : null,
      status: s.status ? String(s.status) : undefined,
      parcel: s.parcel === true
    })),
    created_at: str(row.created_at)
  }
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data as T
}

/** True when the database has not been given 0009_push_targeting.sql yet. */
function missingDeviceColumn(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /p_device_id|Could not find the function|schema cache/i.test(message)
}

// ---------------------------------------------------------------- settings
export async function getSettings(): Promise<Settings> {
  const { data, error } = await supabase.from('settings').select('*').eq('id', 1).maybeSingle()
  if (error) throw new Error(error.message)
  const row = obj(data)
  return {
    cafe_name: str(row.cafe_name) || 'JES Cafe',
    address: str(row.address),
    phone: str(row.phone),
    tax_percent: num(row.tax_percent),
    bill_prefix: str(row.bill_prefix) || 'B',
    receipt_footer: str(row.receipt_footer),
    day_started_at: row.day_started_at ? String(row.day_started_at) : null,
    staff_login_blocked: row.staff_login_blocked === true,
    // Before the 0023 database update the column does not exist yet.
    parcel_charge: row.parcel_charge === null || row.parcel_charge === undefined ? 5 : num(row.parcel_charge)
  }
}

/**
 * Starts a new business day from right now: today's bills and counters begin at
 * zero, while every older record stays saved for the reports.
 */
export async function resetDay(note = ''): Promise<string> {
  const startedAt = await rpc<string>('reset_day', { p_note: note })
  return String(startedAt)
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const { error } = await supabase
    .from('settings')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', 1)
  if (error) throw new Error(error.message)
}

// ------------------------------------------------------------------ menu
export async function listCategories(): Promise<MenuCategory[]> {
  const { data, error } = await supabase
    .from('menu_categories')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []).map((r: Row) => ({
    id: str(r.id),
    name: str(r.name),
    sort_order: num(r.sort_order),
    is_active: Boolean(r.is_active)
  }))
}

export async function listMenu(): Promise<MenuItem[]> {
  const { data, error } = await supabase
    .from('menu_items')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []).map((r: Row) => ({
    id: str(r.id),
    category_id: str(r.category_id),
    name: str(r.name),
    price: num(r.price),
    image_url: r.image_url ? String(r.image_url) : null,
    is_active: Boolean(r.is_active),
    is_sold_out: Boolean(r.is_sold_out),
    sort_order: num(r.sort_order),
    stock_qty: r.stock_qty === null || r.stock_qty === undefined ? null : num(r.stock_qty),
    is_daily_snack: r.is_daily_snack === true
  }))
}

/**
 * Today's snack counts (0023). `remaining` is worked out by the database from
 * today's orders, so it is always what is really left.
 */
export async function listMenuStock(): Promise<MenuStock[]> {
  const rows = await rpc<Row[]>('menu_stock', {})
  return (rows ?? []).map(r => ({
    item_id: str(r.item_id),
    name: str(r.name),
    price: num(r.price),
    category_id: str(r.category_id),
    is_daily_snack: r.is_daily_snack === true,
    stock_qty: r.stock_qty === null || r.stock_qty === undefined ? null : num(r.stock_qty),
    sold: num(r.sold),
    remaining: r.remaining === null || r.remaining === undefined ? null : num(r.remaining)
  }))
}

/**
 * Sets how many of a snack were prepared today (null stops counting it) and
 * whether it belongs in the daily snacks list. Service staff may do this.
 */
export async function setMenuStock(
  itemId: string,
  qty: number | null,
  snack?: boolean
): Promise<void> {
  try {
    await rpc<void>('set_menu_stock', {
      p_item_id: itemId,
      p_qty: qty,
      p_snack: snack ?? null
    })
  } catch (e) {
    if (/set_menu_stock|Could not find the function|schema cache/i.test(msg(e))) {
      throw new Error(
        'Snack counts need the one-time database update: run supabase/migrations/0023_daily_snacks_parcel_charge.sql in Supabase → SQL Editor, then try again.'
      )
    }
    throw e
  }
}

export async function saveMenuItem(input: {
  id?: string
  name: string
  price: number
  category_id: string
  image_url?: string | null
  is_active: boolean
  is_sold_out: boolean
  stock_qty?: number | null
  is_daily_snack?: boolean
}): Promise<void> {
  const payload: Row = {
    name: input.name,
    price: input.price,
    category_id: input.category_id,
    image_url: input.image_url ?? null,
    is_active: input.is_active,
    is_sold_out: input.is_sold_out,
    updated_at: new Date().toISOString()
  }
  // Only sent when the screen knows about them (older database: no column).
  if (input.stock_qty !== undefined) payload.stock_qty = input.stock_qty
  if (input.is_daily_snack !== undefined) payload.is_daily_snack = input.is_daily_snack
  const base: Row = { ...payload }
  delete base.stock_qty
  delete base.is_daily_snack

  async function write(row: Row): Promise<string | null> {
    const { error } = input.id
      ? await supabase.from('menu_items').update(row).eq('id', input.id)
      : await supabase.from('menu_items').insert(row)
    return error ? error.message : null
  }

  let problem = await write(payload)
  // Before the 0023 database update those two columns do not exist yet: save
  // the rest of the item so the menu keeps working.
  if (problem && /stock_qty|is_daily_snack|Could not find|schema cache/i.test(problem)) {
    problem = await write(base)
  }
  if (problem) throw new Error(problem)
}

export async function setItemFlags(
  id: string,
  flags: { is_active?: boolean; is_sold_out?: boolean }
): Promise<void> {
  const { error } = await supabase
    .from('menu_items')
    .update({ ...flags, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (error) throw new Error(error.message)
}

export async function deleteMenuItem(id: string): Promise<void> {
  const { error } = await supabase.from('menu_items').delete().eq('id', id)
  if (error) throw new Error(error.message)
}

export async function saveCategory(input: { id?: string; name: string }): Promise<void> {
  if (input.id) {
    const { error } = await supabase.from('menu_categories').update({ name: input.name }).eq('id', input.id)
    if (error) throw new Error(error.message)
    return
  }
  const { error } = await supabase.from('menu_categories').insert({ name: input.name })
  if (error) throw new Error(error.message)
}

export async function uploadMenuImage(file: File): Promise<string> {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
  const path = `${Date.now()}-${safeName}`
  const { error } = await supabase.storage.from('menu-images').upload(path, file, {
    cacheControl: '3600',
    upsert: true
  })
  if (error) throw new Error(error.message)
  const { data } = supabase.storage.from('menu-images').getPublicUrl(path)
  return data.publicUrl
}

// ---------------------------------------------------------------- tables
export async function listTables(): Promise<CafeTable[]> {
  const { data, error } = await supabase.from('cafe_tables').select('*').order('id', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []).map((r: Row) => ({
    id: num(r.id),
    label: str(r.label),
    status: (r.status === 'occupied' ? 'occupied' : 'available') as 'occupied' | 'available'
  }))
}

export async function setTableStatus(id: number, status: 'available' | 'occupied'): Promise<void> {
  await rpc<void>('set_table_status', { p_table_id: id, p_status: status })
}

// ---------------------------------------------------------------- orders
/** One order with its lines (used by the foreground alert engine). */
export async function getOrder(id: string): Promise<OrderWithItems | null> {
  const { data, error } = await supabase
    .from('orders')
    .select('*, order_items(*), cafe_tables(label)')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data ? mapOrder(obj(data)) : null
}

export async function listOrders(): Promise<OrderWithItems[]> {
  const { data, error } = await supabase
    .from('orders')
    .select('*, order_items(*), cafe_tables(label)')
    .order('created_at', { ascending: false })
    .limit(300)
  if (error) throw new Error(error.message)
  return (data ?? []).map((r: unknown) => mapOrder(obj(r)))
}

/**
 * Only the open orders the working screens show. The kitchen, service and
 * owner boards never need the day's finished orders, so this keeps the live
 * refetch small and quick on a phone.
 */
export async function listActiveOrders(): Promise<OrderWithItems[]> {
  const { data, error } = await supabase
    .from('orders')
    .select('*, order_items(*), cafe_tables(label)')
    .in('status', ['new', 'confirmed', 'ready'])
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) throw new Error(error.message)
  return (data ?? []).map((r: unknown) => mapOrder(obj(r)))
}

export async function createOrder(input: {
  client_token: string
  order_type: OrderType
  table_id: number | null
  note: string
  items: OrderItemInput[]
}): Promise<OrderWithItems> {
  const args = {
    p_client_token: input.client_token,
    p_order_type: input.order_type,
    p_table_id: input.order_type === 'takeaway' ? null : input.table_id,
    p_items: input.items.map(i => ({
      menu_item_id: i.menu_item_id,
      quantity: i.quantity,
      note: i.note
    })),
    p_note: input.note,
    // the phone that took the order: never alerted for its own order
    p_device_id: deviceId()
  }

  let row: Row
  try {
    row = await rpc<Row>('create_order', args)
  } catch (e) {
    // Older database without 0009: submit the order anyway.
    if (!missingDeviceColumn(e)) throw e
    const { p_device_id: _device, ...legacy } = args
    row = await rpc<Row>('create_order', legacy)
  }
  return mapOrder(obj(row))
}

export async function updateOrder(
  id: string,
  expectedVersion: number,
  items: OrderItemInput[],
  note: string,
  tableId: number | null,
  orderType: OrderType
): Promise<OrderChanges | null> {
  const row = await rpc<Row>('update_order', {
    p_order_id: id,
    p_expected_version: expectedVersion,
    p_items: items.map(i => ({
      id: i.id ?? null,
      menu_item_id: i.menu_item_id,
      quantity: i.quantity,
      note: i.note
    })),
    p_note: note,
    p_table_id: tableId,
    p_order_type: orderType
  })
  // The database compares the order before and after this save (0014). When
  // that update has not been run yet, the caller works the change out itself.
  return parseOrderChanges(obj(row).edit_changes)
}

export async function setOrderStatus(id: string, status: 'confirmed' | 'ready'): Promise<void> {
  try {
    await rpc<Row>('set_order_status', {
      p_order_id: id,
      p_status: status,
      // the phone that tapped: never alerted for its own tap
      p_device_id: deviceId()
    })
  } catch (e) {
    // Older database without 0009: still move the order along.
    if (!missingDeviceColumn(e)) throw e
    await rpc<Row>('set_order_status', { p_order_id: id, p_status: status })
  }
}

/**
 * Moves an open dine-in order to another table. Items, kitchen status and the
 * total are untouched; the old table is freed and the new one occupied on every
 * device through the live channel.
 */
export async function changeOrderTable(
  id: string,
  tableId: number,
  expectedVersion: number
): Promise<void> {
  try {
    await rpc<Row>('change_order_table', {
      p_order_id: id,
      p_table_id: tableId,
      p_expected_version: expectedVersion
    })
  } catch (e) {
    if (/change_order_table|Could not find the function|schema cache/i.test(msg(e))) {
      throw new Error(
        'Changing the table needs a one-time database update: run supabase/migrations/0010_table_transfer_and_kitchen_service.sql in Supabase → SQL Editor, then try again.'
      )
    }
    throw e
  }
}

export async function setItemStatus(id: string, status: 'pending' | 'ready'): Promise<void> {
  await rpc<void>('set_item_status', { p_item_id: id, p_status: status })
}

/** Ticks one line as served, synced to every device in real time. */
export async function setItemServed(id: string, served: boolean): Promise<void> {
  await rpc<void>('set_item_served', { p_item_id: id, p_served: served })
}

/**
 * Marks one line of a dine-in order as a parcel (0018). The database function
 * is preferred. If it has not reached the schema cache yet (the "Could not
 * find the function … schema cache" error), the row is written directly so the
 * tick still reaches the kitchen, order track and owner dashboard.
 */
export async function setItemParcel(id: string, parcel: boolean): Promise<void> {
  try {
    await rpc<void>('set_item_parcel', { p_item_id: id, p_parcel: parcel })
    return
  } catch (e) {
    const text = msg(e)
    if (!/set_item_parcel|Could not find the function|schema cache/i.test(text)) throw e
  }

  const { error } = await supabase
    .from('order_items')
    .update({ parcel })
    .eq('id', id)
  if (!error) return

  throw new Error(
    'Parcel marking needs the one-time database update: run supabase/migrations/0018_parcel_staff_lock.sql in Supabase → SQL Editor, then try again.'
  )
}

/** Owner only: force staff out and keep them out, or let them back in. */
export async function saveStaffLoginBlocked(blocked: boolean): Promise<void> {
  await rpc<boolean>('set_staff_login_blocked', { p_blocked: blocked })
}

/** Ticks one extra / increased line of an edited order as served (0017). */
export async function setEditLineServed(
  orderId: string,
  bucket: 'added' | 'increased',
  index: number,
  served: boolean
): Promise<void> {
  await rpc<void>('set_edit_line_served', {
    p_order_id: orderId,
    p_bucket: bucket,
    p_index: index,
    p_served: served
  })
}

export async function cancelOrder(id: string, reason: string): Promise<void> {
  await rpc<Row>('cancel_order', { p_order_id: id, p_reason: reason })
}

/**
 * Permanently removes a test / sample order (and its bill + payment, if it was
 * already billed) so it counts nowhere. Owner only; written to the audit log.
 */
export async function discardOrder(id: string, reason = ''): Promise<void> {
  await rpc<null>('discard_order', { p_order_id: id, p_reason: reason })
}

export async function createBill(input: {
  orderId: string
  method: PaymentMethod
  discount: number
  /** Typed percentage; null when the discount was entered as rupees. */
  discountPercent?: number | null
  discountKind?: 'none' | 'percent' | 'amount'
  taxPercent: number
  tendered: number
  txnRef: string
}): Promise<Bill> {
  const base = {
    p_order_id: input.orderId,
    p_method: input.method,
    p_discount: input.discount,
    p_tax_percent: input.taxPercent,
    p_tendered: input.tendered,
    p_txn_ref: input.txnRef
  }
  let row: Row
  try {
    row = await rpc<Row>('create_bill', {
      ...base,
      p_discount_percent: input.discountPercent ?? null,
      p_discount_kind: input.discountKind ?? null
    })
  } catch (e) {
    // Before the 0019 database update the function has no discount-kind
    // arguments. Save the bill the old way and keep the label on screen.
    if (!/p_discount_percent|p_discount_kind|Could not find the function|schema cache/i.test(msg(e))) {
      throw e
    }
    row = await rpc<Row>('create_bill', base)
  }
  const bill = mapBill(obj(row))
  if (bill.discount_kind === 'amount' && input.discountKind && input.discountKind !== 'amount') {
    return { ...bill, discount_kind: input.discountKind, discount_percent: input.discountPercent ?? 0 }
  }
  return bill
}

// ---------------------------------------------------------------- money
export async function listBills(fromISO?: string, toISO?: string): Promise<Bill[]> {
  let query = supabase.from('bills').select('*').order('created_at', { ascending: false }).limit(1000)
  if (fromISO) query = query.gte('created_at', fromISO)
  if (toISO) query = query.lt('created_at', toISO)
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return (data ?? []).map((r: unknown) => mapBill(obj(r)))
}

export async function listPayments(fromISO?: string, toISO?: string): Promise<Payment[]> {
  let query = supabase.from('payments').select('*').order('created_at', { ascending: false }).limit(1000)
  if (fromISO) query = query.gte('created_at', fromISO)
  if (toISO) query = query.lt('created_at', toISO)
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return (data ?? []).map((r: Row) => ({
    id: str(r.id),
    order_id: str(r.order_id),
    bill_id: r.bill_id ? String(r.bill_id) : null,
    method: r.method as PaymentMethod,
    amount: num(r.amount),
    tendered: r.tendered === null || r.tendered === undefined ? null : num(r.tendered),
    change_due: r.change_due === null || r.change_due === undefined ? null : num(r.change_due),
    txn_ref: r.txn_ref ? String(r.txn_ref) : null,
    created_at: str(r.created_at)
  }))
}

export async function listExpenses(fromDate?: string, toDate?: string): Promise<Expense[]> {
  let query = supabase.from('expenses').select('*').order('spent_on', { ascending: false }).limit(1000)
  if (fromDate) query = query.gte('spent_on', fromDate)
  if (toDate) query = query.lte('spent_on', toDate)
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return (data ?? []).map((r: Row) => ({
    id: str(r.id),
    category: str(r.category) as Expense['category'],
    amount: num(r.amount),
    note: r.note ? String(r.note) : null,
    spent_on: str(r.spent_on),
    created_at: str(r.created_at)
  }))
}

export async function addExpense(input: {
  category: Expense['category']
  amount: number
  note: string
  spent_on: string
}): Promise<void> {
  const { error } = await supabase.from('expenses').insert({
    category: input.category,
    amount: input.amount,
    note: input.note || null,
    spent_on: input.spent_on
  })
  if (error) throw new Error(error.message)
}

export async function deleteExpense(id: string): Promise<void> {
  const { error } = await supabase.from('expenses').delete().eq('id', id)
  if (error) throw new Error(error.message)
}

// ---------------------------------------------------------------- admin
export async function listStaff(): Promise<StaffAccount[]> {
  const rows = await rpc<Row[]>('admin_list_users', {})
  return (rows ?? []).map(r => ({
    id: str(r.id),
    email: r.email ? String(r.email) : null,
    full_name: str(r.full_name),
    role: r.role as StaffAccount['role'],
    created_at: str(r.created_at)
  }))
}

export async function setUserRole(userId: string, role: StaffAccount['role']): Promise<void> {
  await rpc<void>('set_user_role', { p_user_id: userId, p_role: role })
}

/**
 * The owner's switches. Before 0015 has been run the table does not exist:
 * everything counts as ON so the app behaves exactly as before.
 */
export async function listRoleControls(): Promise<RoleControls[]> {
  const { data, error } = await supabase
    .from('role_controls')
    .select('role, alerts_enabled, access_enabled')
  if (error) return []
  return (data ?? []).map((r: Row) => ({
    role: r.role as Role,
    alerts_enabled: Boolean(r.alerts_enabled),
    access_enabled: Boolean(r.access_enabled)
  }))
}

export async function saveRoleControls(
  role: Role,
  alertsEnabled: boolean,
  accessEnabled: boolean
): Promise<void> {
  const { error } = await supabase.rpc('set_role_controls', {
    p_role: role,
    p_alerts_enabled: alertsEnabled,
    p_access_enabled: accessEnabled
  })
  if (!error) return
  if (/set_role_controls|Could not find the function|schema cache/i.test(error.message)) {
    throw new Error(
      'This needs the one-time database update: run supabase/migrations/0015_owner_controls.sql in Supabase → SQL Editor, then try again.'
    )
  }
  throw new Error(error.message)
}

export async function getMyProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, role')
    .eq('id', userId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  const row = obj(data)
  return { id: str(row.id), full_name: str(row.full_name), role: row.role as Profile['role'] }
}
