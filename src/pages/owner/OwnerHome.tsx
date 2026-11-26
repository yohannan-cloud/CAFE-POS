import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  discardOrder,
  getSettings,
  listActiveOrders,
  listBills,
  listMenuStock,
  resetDay
} from '../../lib/api'
import { useLiveQuery } from '../../lib/live'
import { useAuth } from '../../lib/auth'
import { dayStart, todayResetTime, useNow } from '../../lib/day'
import type { Bill, OrderWithItems } from '../../lib/types'
import {
  clockTime,
  minutesAgo,
  money,
  msg,
  orderNo,
  shortDateTime,
  tableTitle
} from '../../lib/utils'
import { EmptyState, ErrorNote, Modal, ParcelBadge, Spinner, StatusPill } from '../../components/UI'
import { TopBar } from '../../components/Shell'
import { OrderComposer } from '../../components/OrderComposer'
import { InstallApp } from '../../components/InstallApp'
import { CancelOrderModal } from '../../components/CancelOrder'
import { ChangeTableModal } from '../../components/ChangeTable'
import { BillingModal } from './BillingModal'
import { OrderedPrintModal, ReceiptModal } from '../../components/Receipt'
import { groupOrderItems } from '../../lib/orderChanges'

const ACTIVE = ['new', 'confirmed', 'ready']

/** How many lines service staff have already ticked off. */
function servedCount(order: OrderWithItems) {
  return order.order_items.filter(i => i.served).length
}

/** True only when every line on the order has been served. */
function isOrderServed(order: OrderWithItems) {
  return order.order_items.length > 0 && order.order_items.every(i => i.served)
}

/** True only when the kitchen has marked every line ready. */
function isKitchenDone(order: OrderWithItems) {
  return order.order_items.length > 0 && order.order_items.every(i => i.status === 'ready')
}

/**
 * The owner's COMPLETED means both sides finished: the kitchen marked every
 * item ready and service staff served every item. Until then it is PENDING.
 */
function isOrderComplete(order: OrderWithItems) {
  return isKitchenDone(order) && isOrderServed(order)
}

/** Green COMPLETED only when kitchen and service are both done. */
function ServeStateBadge({ order }: { order: OrderWithItems }) {
  if (isOrderComplete(order)) {
    return (
      <span
        className="pill border border-emerald-300 bg-emerald-500 text-white"
        title="Kitchen marked every item ready and service served every item"
      >
        Completed
      </span>
    )
  }
  const notReady = order.order_items.filter(i => i.status !== 'ready').length
  const notServed = order.order_items.length - servedCount(order)
  const waiting: string[] = []
  if (notReady > 0) waiting.push(`kitchen ${notReady} to cook`)
  if (notServed > 0) waiting.push(`service ${notServed} to serve`)
  return (
    <span
      className="pill border border-amber-300 bg-amber-100 text-amber-900"
      title={waiting.length > 0 ? `Still waiting: ${waiting.join(' · ')}` : 'Not finished yet'}
    >
      Pending
    </span>
  )
}

/** Friendlier text when the database has not had the 0005 update yet. */
function resetHint(e: unknown): string {
  const text = msg(e)
  return /reset_day|discard_order|Could not find the function|schema cache/i.test(text)
    ? 'This needs a one-time database update: run supabase/migrations/0005_day_reset.sql in Supabase → SQL Editor, then try again.'
    : text
}

export function OwnerHome() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const [tab, setTab] = useState<'orders' | 'billing'>('orders')

  const settingsQ = useLiveQuery(getSettings, [], ['settings'])
  const now = useNow()
  const dayBegin = dayStart(settingsQ.data, now)
  const dayBeginISO = dayBegin.toISOString()
  const resetAt = todayResetTime(settingsQ.data, now)

  const ordersQ = useLiveQuery(listActiveOrders, [], ['orders', 'order_items', 'cafe_tables'])
  // Today's snack counts set by service staff (0023).
  const stockQ = useLiveQuery(listMenuStock, [], ['menu_items', 'order_items', 'orders'])
  const billsQ = useLiveQuery(() => listBills(dayBeginISO), [dayBeginISO], ['bills', 'payments'])

  const [detail, setDetail] = useState<OrderWithItems | null>(null)
  const [editing, setEditing] = useState<OrderWithItems | null>(null)
  const [billing, setBilling] = useState<OrderWithItems | null>(null)
  const [cancelling, setCancelling] = useState<OrderWithItems | null>(null)
  const [printing, setPrinting] = useState<OrderWithItems | null>(null)
  const [changingTable, setChangingTable] = useState<OrderWithItems | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<Bill | null>(null)
  const [resetOpen, setResetOpen] = useState(false)
  const [discarding, setDiscarding] = useState<OrderWithItems | null>(null)
  const [discardReason, setDiscardReason] = useState('')

  const settings = settingsQ.data
  const orders = ordersQ.data ?? []
  const active = orders.filter(o => ACTIVE.includes(o.status))
  const bills = billsQ.data ?? []
  const todayTotal = bills.reduce((sum, b) => sum + b.total, 0)
  const snacks = (stockQ.data ?? []).filter(s => s.is_daily_snack)
  const snacksLow = snacks.filter(s => s.remaining !== null && s.remaining <= 2).length

  function refreshAll() {
    ordersQ.reload()
    billsQ.reload()
  }

  async function doReset() {
    setBusy(true)
    setError(null)
    try {
      await resetDay()
      setResetOpen(false)
      refreshAll()
      settingsQ.reload()
    } catch (e) {
      setError(resetHint(e))
    } finally {
      setBusy(false)
    }
  }

  async function doDiscard() {
    if (!discarding) return
    setBusy(true)
    setError(null)
    try {
      await discardOrder(discarding.id, discardReason.trim())
      setDiscarding(null)
      setDiscardReason('')
      setDetail(null)
      refreshAll()
    } catch (e) {
      setError(resetHint(e))
    } finally {
      setBusy(false)
    }
  }

  if (ordersQ.loading && !ordersQ.data) {
    return (
      <div className="min-h-screen bg-cafe-50">
        <TopBar title="Owner" />
        <Spinner label="Loading dashboard…" />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-cafe-50 pb-10">
      <TopBar title="Owner" subtitle={`${profile?.full_name ?? ''} · Today ${money(todayTotal)}`} />

      <main className="mx-auto max-w-5xl space-y-4 px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-xl font-extrabold text-cafe-900">Cafe dashboard</h1>
            <p className="text-xs font-semibold text-cafe-500">
              {active.length} active order{active.length === 1 ? '' : 's'} · {bills.length} bill
              {bills.length === 1 ? '' : 's'} today
              {resetAt ? ` · day started ${clockTime(resetAt.toISOString())}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => navigate('/staff')} className="btn-ghost btn-sm">
              Service
            </button>
            <button type="button" onClick={() => navigate('/kitchen')} className="btn-ghost btn-sm">
              Kitchen
            </button>
            <button
              type="button"
              onClick={() => {
                setResetOpen(true)
                setError(null)
              }}
              className="btn-ghost btn-sm"
            >
              Reset day
            </button>
            <button type="button" onClick={() => navigate('/owner/admin')} className="btn-primary btn-sm">
              Admin panel
            </button>
            <InstallApp compact />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setTab('orders')}
            className={`rounded-2xl border px-4 py-3 text-left ${
              tab === 'orders'
                ? 'border-gold-500 bg-gold-400 text-[#0b0b0d]'
                : 'border-cafe-100 bg-cafe-100 text-cafe-800'
            }`}
          >
            <span className="block text-xs font-bold uppercase tracking-wide">
              Active orders
            </span>
            <span className="text-2xl font-extrabold">{active.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('billing')}
            className={`rounded-2xl border px-4 py-3 text-left ${
              tab === 'billing'
                ? 'border-gold-500 bg-gold-400 text-[#0b0b0d]'
                : 'border-cafe-100 bg-cafe-100 text-cafe-800'
            }`}
          >
            <span className="block text-xs font-bold uppercase tracking-wide">Billing</span>
            <span className="text-2xl font-extrabold">{money(todayTotal)}</span>
          </button>
        </div>

        <ErrorNote>{ordersQ.error ?? billsQ.error ?? error}</ErrorNote>

        {snacks.length > 0 ? (
          <section className="card space-y-2 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wide text-cafe-500">
                Snacks stock
              </h2>
              <span
                className={`pill ${
                  snacksLow > 0 ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {snacksLow > 0 ? `${snacksLow} low or finished` : 'All in stock'}
              </span>
            </div>
            <ul className="flex flex-wrap gap-1.5">
              {snacks.map(s => (
                <li
                  key={s.item_id}
                  className={`pill ${
                    s.remaining === null
                      ? 'bg-cafe-100 text-cafe-600'
                      : s.remaining <= 0
                        ? 'bg-red-100 text-red-700'
                        : s.remaining <= 2
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-emerald-100 text-emerald-800'
                  }`}
                  title={`${s.sold} sold today`}
                >
                  {s.name} ·{' '}
                  {s.remaining === null ? 'not counted' : s.remaining <= 0 ? 'finished' : `${s.remaining} left`}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {tab === 'orders' ? (
          active.length === 0 ? (
            <EmptyState title="No active orders" hint="Orders appear here the moment staff send them." />
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {active.map(order => (
                <li key={order.id} className="card space-y-2 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex min-w-0 items-center gap-1.5 text-3xl font-extrabold leading-none text-cafe-900">
                        <span className="truncate">{tableTitle(order)}</span>
                        {order.order_items.some(i => i.parcel) ? <ParcelBadge /> : null}
                      </p>
                      <p className="mt-1 text-[11px] font-bold uppercase tracking-wide text-cafe-400">
                        {orderNo(order.order_number)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="flex flex-wrap justify-end gap-1">
                        {/* Once both sides finish only COMPLETED stays. */}
                        {isOrderComplete(order) ? null : <StatusPill status={order.status} />}
                        <ServeStateBadge order={order} />
                      </div>
                      <p className="mt-1 text-[11px] font-semibold text-cafe-400">
                        {clockTime(order.created_at)} · {minutesAgo(order.created_at)} min
                      </p>
                    </div>
                  </div>

                  {/* The owner reads one line per dish: identical lines are
                      folded together here only (kitchen and service keep them
                      apart so each add-on has its own ticks). */}
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold text-cafe-700">
                    {groupOrderItems(order.order_items).map(item => (
                      <span key={`${item.name}-${item.note ?? ''}`} className="inline-flex items-center gap-1">
                        {item.quantity}× {item.name}
                        {item.parcel ? <ParcelBadge /> : null}
                      </span>
                    ))}
                  </p>
                  {order.order_items.some(i => i.note) ? (
                    <p className="rounded-lg bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800">
                      {groupOrderItems(order.order_items)
                        .filter(i => i.note)
                        .map(i => `${i.quantity}× ${i.name}: ${i.note}`)
                        .join(' · ')}
                    </p>
                  ) : null}

                  <div className="flex items-center justify-between border-t border-cafe-100 pt-2">
                    <span className="text-base font-extrabold">{money(order.total)}</span>
                    <div className="flex flex-wrap justify-end gap-2">
                      <button type="button" onClick={() => setDetail(order)} className="btn-ghost btn-sm">
                        View
                      </button>
                      <button type="button" onClick={() => setEditing(order)} className="btn-ghost btn-sm">
                        Edit
                      </button>
                      {order.order_type === 'dine_in' ? (
                        <button
                          type="button"
                          onClick={() => setChangingTable(order)}
                          className="btn-ghost btn-sm"
                        >
                          Change table
                        </button>
                      ) : null}
                      <button type="button" onClick={() => setPrinting(order)} className="btn-ghost btn-sm">
                        Print
                      </button>
                      <button type="button" onClick={() => setBilling(order)} className="btn-green btn-sm">
                        Bill
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCancelling(order)
                          setError(null)
                        }}
                        className="btn-sm rounded-xl border border-red-200 bg-cafe-100 px-3 py-2 text-xs font-bold text-red-700"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )
        ) : (
          <div className="space-y-4">
            <section className="space-y-2">
              <h2 className="text-sm font-extrabold uppercase tracking-wide text-cafe-600">
                Unpaid orders
              </h2>
              {active.length === 0 ? (
                <p className="rounded-xl border border-dashed border-cafe-200 px-3 py-4 text-center text-xs font-semibold text-cafe-400">
                  Every order is settled.
                </p>
              ) : (
                <ul className="divide-y divide-cafe-100 overflow-hidden rounded-2xl border border-cafe-100 bg-cafe-100">
                  {active.map(order => (
                    <li
                      key={order.id}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold leading-tight">
                          {orderNo(order.order_number)}{' '}
                          <span className="text-xs font-bold uppercase text-cafe-500">
                            {order.order_type === 'takeaway' ? 'Takeaway' : order.table_label}
                          </span>
                        </p>
                        <p className="flex flex-wrap items-center gap-1.5 text-xs text-cafe-500">
                          <span>
                            {order.order_items.length} items · {order.status}
                          </span>
                          <ServeStateBadge order={order} />
                          {order.order_items.some(i => i.parcel) ? (
                            <ParcelBadge />
                          ) : null}
                        </p>
                      </div>
                      <span className="shrink-0 font-extrabold">{money(order.total)}</span>
                      <button type="button" onClick={() => setBilling(order)} className="btn-primary btn-sm shrink-0">
                        Bill
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold uppercase tracking-wide text-cafe-600">
                  Today’s bills
                </h2>
                <span className="pill bg-emerald-100 text-emerald-800">{money(todayTotal)}</span>
              </div>
              {bills.length === 0 ? (
                <p className="rounded-xl border border-dashed border-cafe-200 px-3 py-4 text-center text-xs font-semibold text-cafe-400">
                  No bills yet today.
                </p>
              ) : (
                <ul className="divide-y divide-cafe-100 overflow-hidden rounded-2xl border border-cafe-100 bg-cafe-100">
                  {bills.map(bill => (
                    <li
                      key={bill.id}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold leading-tight">
                          {orderNo(bill.order_number)}{' '}
                          <span className="text-xs font-bold uppercase text-cafe-500">
                            {bill.order_type === 'takeaway' ? 'Takeaway' : bill.table_label}
                          </span>
                        </p>
                        <p className="text-xs text-cafe-500">
                          {shortDateTime(bill.created_at)} · {bill.payment_method.toUpperCase()}
                        </p>
                      </div>
                      <span className="shrink-0 font-extrabold">{money(bill.total)}</span>
                      <button type="button" onClick={() => setReceipt(bill)} className="btn-ghost btn-sm shrink-0">
                        Receipt
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </main>

      {detail ? (
        <Modal
          title={`Order ${orderNo(detail.order_number)}`}
          subtitle={`${detail.order_type === 'takeaway' ? 'Takeaway' : detail.table_label} · ${clockTime(detail.created_at)}`}
          onClose={() => setDetail(null)}
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {isOrderComplete(detail) ? null : <StatusPill status={detail.status} />}
              <ServeStateBadge order={detail} />
              {detail.order_items.some(i => i.parcel) ? <ParcelBadge /> : null}
            </div>
            <div className="rounded-xl border border-cafe-100 bg-cafe-100 px-3 py-2 text-xs font-semibold text-cafe-700">
              <p>
                {servedCount(detail)} of {detail.order_items.length} item
                {detail.order_items.length === 1 ? '' : 's'} served ·{' '}
                <b
                  className={
                    isOrderComplete(detail) ? 'text-emerald-700' : 'text-amber-800'
                  }
                >
                  {isOrderComplete(detail) ? 'Completed' : 'Pending'}
                </b>
              </p>
              <p className="mt-0.5 text-[11px] font-semibold text-cafe-500">
                {isOrderComplete(detail)
                  ? 'Kitchen marked every item ready and service staff served every item.'
                  : `Kitchen: ${
                      detail.status === 'new'
                        ? 'waiting to confirm'
                        : detail.status === 'confirmed'
                          ? 'cooking'
                          : detail.status === 'ready'
                            ? 'ready to serve'
                            : detail.status
                    }`}
              </p>
            </div>
            <ul className="space-y-1 text-sm">
              {groupOrderItems(detail.order_items).map(item => (
                <li
                  key={`${item.name}-${item.note ?? ''}`}
                  className="flex justify-between gap-2 border-b border-cafe-100 pb-1"
                >
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1 font-bold">
                      <span>
                        {item.quantity}× {item.name}
                      </span>
                      {item.parcel ? <ParcelBadge /> : null}
                      <span
                        className={`pill ${
                          item.served
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {item.served ? 'Completed' : 'Pending'}
                      </span>
                      {!item.served && item.ready ? (
                        <span className="pill bg-emerald-50 text-emerald-700">Kitchen ready</span>
                      ) : null}
                    </p>
                    {item.note ? <p className="text-xs text-amber-700">Note: {item.note}</p> : null}
                  </div>
                  <span className="shrink-0 font-semibold">{money(item.total)}</span>
                </li>
              ))}
            </ul>
            {detail.note ? (
              <p className="rounded-lg bg-amber-50 px-2 py-1 text-sm font-semibold text-amber-800">
                Order note: {detail.note}
              </p>
            ) : null}
            {(detail.parcel_charge ?? 0) > 0 ? (
              <div className="flex justify-between text-xs font-bold text-cafe-600">
                <span>Parcel charge</span>
                <span>{money(detail.parcel_charge)}</span>
              </div>
            ) : null}
            <div className="flex justify-between text-base font-extrabold">
              <span>Total</span>
              <span>{money(detail.total)}</span>
            </div>
            <p className="text-xs text-cafe-500">
              Created {shortDateTime(detail.created_at)} · version {detail.version}
            </p>
            <button
              type="button"
              onClick={() => {
                setDiscarding(detail)
                setDiscardReason('')
                setError(null)
                setDetail(null)
              }}
              className="btn-sm rounded-xl border border-red-200 bg-cafe-100 px-3 py-2 text-xs font-bold text-red-700"
            >
              Discard this order
            </button>
          </div>
        </Modal>
      ) : null}

      {editing ? (
        <Modal
          title={`Edit order ${orderNo(editing.order_number)}`}
          subtitle="Saving sends the order back to the kitchen."
          onClose={() => setEditing(null)}
          wide
        >
          <OrderComposer
            order={editing}
            onSaved={() => {
              setEditing(null)
              ordersQ.reload()
            }}
          />
        </Modal>
      ) : null}

      {billing && settings ? (
        <BillingModal
          order={billing}
          settings={settings}
          onClose={() => setBilling(null)}
          onPaid={refreshAll}
        />
      ) : null}

      {changingTable ? (
        <ChangeTableModal
          order={changingTable}
          onClose={() => setChangingTable(null)}
          onDone={() => {
            setChangingTable(null)
            refreshAll()
          }}
        />
      ) : null}

      {receipt && settings ? (
        <ReceiptModal bill={receipt} settings={settings} onClose={() => setReceipt(null)} />
      ) : null}

      {printing && settings ? (
        <OrderedPrintModal
          order={printing}
          settings={settings}
          onClose={() => setPrinting(null)}
        />
      ) : null}

      {resetOpen ? (
        <Modal
          title="Start a new day?"
          subtitle="Today’s bills and counters go back to zero — nothing is deleted."
          onClose={() => setResetOpen(false)}
        >
          <div className="space-y-3">
            <div className="space-y-2 rounded-xl bg-cafe-50 p-3 text-sm text-cafe-700">
              <p>
                Today already resets by itself at <b>12:00 midnight</b>. Use this only when you want
                the new day to start right now.
              </p>
              <p>
                Everything sold so far stays saved in Admin panel → Today, Monthly sales and Order
                history, so reports and old receipts are never lost.
              </p>
              <p>Unpaid open orders stay open, and tables with no open order are freed.</p>
            </div>
            {resetAt ? (
              <p className="text-xs font-semibold text-cafe-500">
                This day was already reset at {clockTime(resetAt.toISOString())}.
              </p>
            ) : null}
            <ErrorNote>{error}</ErrorNote>
            <button
              type="button"
              disabled={busy}
              onClick={() => void doReset()}
              className="btn-primary w-full"
            >
              {busy ? 'Starting new day…' : 'Reset now — start a fresh day'}
            </button>
          </div>
        </Modal>
      ) : null}

      {discarding ? (
        <Modal
          title={`Discard order ${orderNo(discarding.order_number)}`}
          subtitle="For sample or test orders."
          onClose={() => setDiscarding(null)}
        >
          <div className="space-y-3">
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <p className="font-extrabold">This removes the order completely.</p>
              <p className="mt-1">
                It disappears from today’s orders and billing lists and from every total. If it was
                already billed, that bill and its payment are removed too.
              </p>
            </div>
            <label className="block">
              <span className="label">Reason (optional)</span>
              <input
                className="input"
                value={discardReason}
                onChange={e => setDiscardReason(e.target.value)}
                placeholder="e.g. test order"
              />
            </label>
            <ErrorNote>{error}</ErrorNote>
            <button
              type="button"
              disabled={busy}
              onClick={() => void doDiscard()}
              className="btn-danger w-full"
            >
              {busy ? 'Discarding…' : 'Discard this order'}
            </button>
          </div>
        </Modal>
      ) : null}

      {cancelling ? (
        <CancelOrderModal
          order={cancelling}
          onClose={() => setCancelling(null)}
          onDone={() => {
            setCancelling(null)
            setDetail(null)
            refreshAll()
          }}
        />
      ) : null}
    </div>
  )
}
