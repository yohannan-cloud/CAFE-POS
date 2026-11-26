export type Role = 'owner' | 'service' | 'kitchen'
export type OrderType = 'dine_in' | 'takeaway'
export type OrderStatus = 'new' | 'confirmed' | 'ready' | 'completed' | 'cancelled'
export type ItemStatus = 'pending' | 'ready'
export type PaymentMethod = 'cash' | 'upi' | 'other'

export interface Profile {
  id: string
  full_name: string
  role: Role
}

/** The owner's switches for one role (migration 0015). */
export interface RoleControls {
  role: Role
  alerts_enabled: boolean
  access_enabled: boolean
}

export interface Settings {
  cafe_name: string
  address: string
  phone: string
  tax_percent: number
  bill_prefix: string
  receipt_footer: string
  /** Moment the owner last pressed “Reset day”; null = plain midnight days. */
  day_started_at: string | null
  /** Owner switch: true blocks service and kitchen staff from signing in. */
  staff_login_blocked: boolean
  /** Rupees charged for one parcel, added to the order automatically (0023). */
  parcel_charge: number
}

export interface MenuCategory {
  id: string
  name: string
  sort_order: number
  is_active: boolean
}

export interface MenuItem {
  id: string
  category_id: string
  name: string
  price: number
  image_url: string | null
  is_active: boolean
  is_sold_out: boolean
  sort_order: number
  /** How many were prepared for today; null = not counted (0023). */
  stock_qty: number | null
  /** Listed in the service staff "Daily snacks" section (0023). */
  is_daily_snack: boolean
}

/** One menu item with today's snack count and what is still left (0023). */
export interface MenuStock {
  item_id: string
  name: string
  price: number
  category_id: string
  is_daily_snack: boolean
  stock_qty: number | null
  sold: number
  remaining: number | null
}

export interface CafeTable {
  id: number
  label: string
  status: 'available' | 'occupied'
}

export interface OrderItem {
  id: string
  order_id: string
  menu_item_id: string | null
  name: string
  price: number
  quantity: number
  note: string | null
  status: ItemStatus
  /** Ticked by service when this item reached the customer. */
  served: boolean
  served_at: string | null
  /** Packed as a parcel on a dine-in order (0018). */
  parcel: boolean
  created_at: string
}

/** One changed line from the last edit: +2× of a drink, or 1× taken off. */
export interface OrderChangeLine {
  name: string
  /** How many were added, increased, decreased or removed. */
  quantity: number
  /** The quantity on the order now (not set for a fully removed line). */
  now?: number
  /** Ticked on the "edited" line itself, separate from the order line (0017). */
  served?: boolean
  served_at?: string
}

/** What the last edit changed, saved with the order (migration 0014). */
export interface OrderChanges {
  added: OrderChangeLine[]
  increased: OrderChangeLine[]
  decreased: OrderChangeLine[]
  removed: OrderChangeLine[]
  by?: string
  at?: string
  version?: number
}

export interface Order {
  id: string
  order_number: number
  order_type: OrderType
  table_id: number | null
  table_label: string | null
  status: OrderStatus
  note: string | null
  subtotal: number
  /** Parcel money already inside the total (0023). */
  parcel_charge: number
  discount: number
  tax_percent: number
  tax_total: number
  total: number
  version: number
  created_by: string | null
  created_at: string
  updated_at: string
  cancelled_at: string | null
  cancel_reason: string | null
  /** Null until the order is edited on a database that has 0014. */
  edit_changes: OrderChanges | null
}

export interface OrderWithItems extends Order {
  order_items: OrderItem[]
}

export interface OrderItemInput {
  id?: string
  menu_item_id: string
  quantity: number
  note: string | null
}

export interface BillItem {
  name: string
  price: number
  quantity: number
  note: string | null
  status?: string
  /** Packed as a parcel on this line (0023). */
  parcel?: boolean
}

export interface Bill {
  id: string
  bill_number: number
  order_id: string
  order_number: number
  order_type: OrderType
  table_label: string | null
  subtotal: number
  /** Parcel money frozen on this bill (0023). */
  parcel_charge: number
  discount: number
  /** How the discount was entered (0019): a percentage or a rupee amount. */
  discount_kind?: 'none' | 'percent' | 'amount'
  /** The percentage typed at billing time; 0 when a rupee amount was used. */
  discount_percent?: number
  tax_percent: number
  tax_total: number
  total: number
  payment_method: PaymentMethod
  items_snapshot: BillItem[]
  created_at: string
}

export interface Payment {
  id: string
  order_id: string
  bill_id: string | null
  method: PaymentMethod
  amount: number
  tendered: number | null
  change_due: number | null
  txn_ref: string | null
  created_at: string
}

export interface Expense {
  id: string
  category: 'ingredients' | 'electricity' | 'rent' | 'salary' | 'other'
  amount: number
  note: string | null
  spent_on: string
  created_at: string
}

export interface StaffAccount {
  id: string
  email: string | null
  full_name: string
  role: Role
  created_at: string
}
