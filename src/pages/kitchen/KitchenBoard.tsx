import { useEffect, useRef, useState } from 'react'
import { listActiveOrders, listMenuStock, setItemStatus, setOrderStatus } from '../../lib/api'
import { useLiveQuery } from '../../lib/live'
import type { OrderItem, OrderStatus, OrderWithItems } from '../../lib/types'
import { chime, clockTime, minutesAgo, money, msg, orderNo, tableTitle } from '../../lib/utils'
import { EmptyState, ErrorNote, ParcelBadge, Spinner } from '../../components/UI'
import { ModeSwitch, TopBar } from '../../components/Shell'
import { useAuth } from '../../lib/auth'
import { useControls } from '../../lib/controls'
import { CancelOrderModal } from '../../components/CancelOrder'
import { EditedItems } from '../../components/EditedItems'
import {
  allItemsReady,
  allItemsServed,
  hasItemChanges,
  withServedFromItems
} from '../../lib/orderChanges'
import { itemsSummary, notifyEvent } from '../../lib/push'
import { markOwnAction, markOwnItem } from '../../lib/alerts'

const SOUND_KEY = 'cafe-kitchen-sound'

const SECTIONS: { status: OrderStatus; title: string; tone: string }[] = [
  { status: 'new', title: 'New orders', tone: 'border-amber-300' },
  { status: 'confirmed', title: 'Confirmed — cooking', tone: 'border-blue-300' },
  { status: 'ready', title: 'Ready to serve', tone: 'border-emerald-300' }
]

export function KitchenBoard() {
  const { profile } = useAuth()
  const { alertsOn, accessOn } = useControls()
  const ordersQ = useLiveQuery(listActiveOrders, [], ['orders', 'order_items', 'cafe_tables'])
  // Snack counts service staff set today (0023): the kitchen sees what is left.
  const stockQ = useLiveQuery(listMenuStock, [], ['menu_items', 'order_items', 'orders'])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<OrderWithItems | null>(null)
  const [sound, setSound] = useState<boolean>(() => localStorage.getItem(SOUND_KEY) !== 'off')

  const orders = ordersQ.data ?? []
  const newCount = orders.filter(o => o.status === 'new').length
  const previousNew = useRef<number | null>(null)

  // The owner can mute the kitchen: no beep then, here or on the phone.
  const canRing = sound && alertsOn('kitchen') && accessOn('kitchen')

  useEffect(() => {
    if (previousNew.current !== null && newCount > previousNew.current && canRing) chime()
    previousNew.current = newCount
  }, [newCount, canRing])

  function toggleSound() {
    const next = !sound
    setSound(next)
    localStorage.setItem(SOUND_KEY, next ? 'on' : 'off')
    if (next) chime()
  }

  async function advance(order: OrderWithItems, status: 'confirmed' | 'ready') {
    setBusyId(order.id)
    setError(null)
    // This phone's own tap never rings or banners itself.
    markOwnAction(order.id)
    try {
      await setOrderStatus(order.id, status)
      ordersQ.reload()
      if (status === 'ready') {
        // Sent even when the database already pushed: the same tag replaces the
        // banner on the service phone, and a stale claim can no longer silence
        // the kitchen's "ready" alert.
        void notifyEvent(
          'order_ready',
          {
            title: `Ready — waiting for service · ${tableTitle(order)}`,
            body: `${itemsSummary(order.order_items)} · ${orderNo(order.order_number)} is ready to serve.`,
            items: order.order_items.map(i => `${i.quantity}x ${i.name}`),
            url: '/staff/track',
            tag: `ready-${order.id}`,
            orderId: order.id
          },
          { force: true }
        )
      }
    } catch (e) {
      setError(msg(e))
    } finally {
      setBusyId(null)
    }
  }

  /** Ticks one prepared plate. The cooks' phones never ring for their own tap. */
  async function toggleItem(order: OrderWithItems, item: OrderItem, ready: boolean) {
    setError(null)
    markOwnItem(order.id, item.id)
    try {
      await setItemStatus(item.id, ready ? 'ready' : 'pending')
      ordersQ.reload()
      if (ready) {
        // The service phone hears every plate as it leaves the pass.
        void notifyEvent(
          'order_ready',
          {
            title: `Item ready · ${tableTitle(order)}`,
            body: `${item.quantity}x ${item.name} is ready · ${orderNo(order.order_number)}`,
            items: [`${item.quantity}x ${item.name}`],
            url: '/staff/track',
            tag: `item-${item.id}`
          },
          { force: true }
        )
      }
    } catch (e) {
      setError(msg(e))
    }
  }

  return (
    <div className="min-h-screen bg-cafe-50 pb-10">
      <TopBar title="Kitchen" />
      <ModeSwitch
        links={[
          { to: '/staff', label: 'Service menu' },
          ...(profile?.role === 'owner' ? [{ to: '/owner', label: 'Dashboard' }] : [])
        ]}
        hint="Need to take an order? Open the service menu, then come straight back here."
      />
      <main className="mx-auto max-w-6xl space-y-4 px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-xl font-extrabold text-cafe-900">Kitchen board</h1>
            <p className="text-xs font-semibold text-cafe-500">
              Confirm the order, then mark it ready when it leaves the pass.
            </p>
          </div>
          <button type="button" onClick={toggleSound} className="btn-ghost btn-sm shrink-0 whitespace-nowrap">
            {sound ? '🔔 Sound on' : '🔕 Sound off'}
          </button>
        </div>

        <ErrorNote>{error ?? ordersQ.error}</ErrorNote>

        {(stockQ.data ?? []).some(s => s.is_daily_snack) ? (
          <div className="card flex flex-wrap items-center gap-1.5 p-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wide text-cafe-500">
              Snacks left
            </span>
            {(stockQ.data ?? [])
              .filter(s => s.is_daily_snack)
              .map(s => (
                <span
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
                >
                  {s.name} · {s.remaining === null ? '—' : s.remaining <= 0 ? 'out' : s.remaining}
                </span>
              ))}
          </div>
        ) : null}

        {ordersQ.loading && !ordersQ.data ? <Spinner label="Loading tickets…" /> : null}

        {SECTIONS.map(section => {
          const tickets = orders
            .filter(o => o.status === section.status)
            .sort((a, b) => a.created_at.localeCompare(b.created_at))
          return (
            <section key={section.status} className="space-y-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-extrabold uppercase tracking-wide text-cafe-600">
                  {section.title}
                </h2>
                <span className="pill bg-cafe-100 text-cafe-600">{tickets.length}</span>
              </div>

              {tickets.length === 0 ? (
                <p className="rounded-xl border border-dashed border-cafe-200 px-3 py-4 text-center text-xs font-semibold text-cafe-400">
                  Nothing here right now.
                </p>
              ) : (
                <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {tickets.map(order => (
                    <li
                      key={order.id}
                      className={`card flex flex-col gap-2 border-l-4 p-3 ${section.tone}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-3xl font-extrabold leading-none text-cafe-900">
                            {tableTitle(order)}
                          </p>
                          <p className="mt-1 text-[11px] font-bold uppercase tracking-wide text-cafe-400">
                            {orderNo(order.order_number)}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          {allItemsReady(order.order_items) ? (
                            <span
                              className="pill bg-emerald-500 text-white"
                              title="Every item on this order is marked ready"
                            >
                              Completed
                            </span>
                          ) : (
                            <span
                              className="pill bg-amber-100 text-amber-800"
                              title="Items still to mark ready"
                            >
                              Pending{' '}
                              {order.order_items.filter(i => i.status !== 'ready').length}/
                              {order.order_items.length}
                            </span>
                          )}
                          <p className="mt-1 text-xs font-bold text-cafe-500">
                            {clockTime(order.created_at)}
                          </p>
                          <p className="text-[11px] font-semibold text-cafe-400">
                            {minutesAgo(order.created_at)} min ago
                          </p>
                          {order.edit_changes && hasItemChanges(order.edit_changes) ? (
                            <p className="pill mt-1 bg-amber-100 text-amber-800">Edited</p>
                          ) : null}
                        </div>
                      </div>

                      {(() => {
                        const added = new Set(
                          (order.edit_changes?.added ?? []).map(l => l.name.trim().toLowerCase())
                        )
                        const extra = new Map<string, number>()
                        for (const line of order.edit_changes?.increased ?? []) {
                          const key = line.name.trim().toLowerCase()
                          extra.set(key, (extra.get(key) ?? 0) + line.quantity)
                        }
                        const allReady = allItemsReady(order.order_items)
                        // Parcel is stored per line (0018); the edited block
                        // shows the same badge for the lines it lists.
                        const parcelNames = new Set(
                          order.order_items
                            .filter(i => i.parcel)
                            .map(i => i.name.trim().toLowerCase())
                        )
                        return (
                          <>
                            <ul className="space-y-1 border-y border-cafe-100 py-2 text-sm">
                              {order.order_items.map(item => {
                                const key = item.name.trim().toLowerCase()
                                const isNew = added.has(key)
                                const extraQty = extra.get(key) ?? 0
                                const isReady = item.status === 'ready'
                                return (
                                  <li
                                    key={item.id}
                                    className="flex items-start justify-between gap-2"
                                  >
                                    <div className="min-w-0">
                                      <span
                                        className={`font-extrabold ${
                                          isReady || item.served ? 'text-cafe-400 line-through' : ''
                                        }`}
                                      >
                                        {item.quantity}×{' '}
                                        <span className="font-semibold">{item.name}</span>
                                      </span>
                                      {isNew ? (
                                        <span className="ml-1 pill bg-gold-400/20 text-gold-300">
                                          new
                                        </span>
                                      ) : null}
                                      {extraQty > 0 ? (
                                        <span className="ml-1 pill bg-amber-100 text-amber-800">
                                          +{extraQty} extra
                                        </span>
                                      ) : null}
                                      {item.parcel ? (
                                        <ParcelBadge className="ml-1 align-middle" />
                                      ) : null}
                                      {item.note ? (
                                        <p className="text-xs font-bold text-amber-700">
                                          ↳ {item.note}
                                        </p>
                                      ) : null}
                                    </div>
                                    <div className="shrink-0">
                                      {item.served ? (
                                        <span className="pill bg-emerald-500 text-white">
                                          Served
                                        </span>
                                      ) : order.status === 'new' ||
                                        order.status === 'confirmed' ||
                                        !allReady ? (
                                        <label
                                          className={`flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-extrabold uppercase ${
                                            isReady
                                              ? 'border-emerald-400 bg-emerald-500 text-white'
                                              : 'border-cafe-300 text-cafe-500'
                                          }`}
                                        >
                                          <input
                                            type="checkbox"
                                            className="h-4 w-4 accent-emerald-600"
                                            checked={isReady}
                                            onChange={e =>
                                              void toggleItem(order, item, e.target.checked)
                                            }
                                          />
                                          Ready
                                        </label>
                                      ) : isReady ? (
                                        <span className="pill bg-emerald-100 text-emerald-800">
                                          Ready
                                        </span>
                                      ) : (
                                        <span className="pill bg-amber-100 text-amber-800">
                                          Pending
                                        </span>
                                      )}
                                    </div>
                                  </li>
                                )
                              })}
                            </ul>

                            {order.edit_changes ? (
                              <EditedItems
                                changes={withServedFromItems(order.order_items, order.edit_changes)}
                                orderId={order.id}
                                readOnly
                                parcelNames={parcelNames}
                              />
                            ) : null}

                            {order.status === 'confirmed' && allReady ? (
                              <p className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-center text-xs font-extrabold uppercase text-emerald-800">
                                All items ready — press Mark as ready
                              </p>
                            ) : null}
                          </>
                        )
                      })()}

                      {order.note ? (
                        <p className="rounded-lg bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800">
                          Note: {order.note}
                        </p>
                      ) : null}

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-cafe-500">
                          {order.order_items.reduce((n, i) => n + i.quantity, 0)} items ·{' '}
                          {money(order.total)}
                        </span>
                      </div>

                      {order.status === 'new' ? (
                        <button
                          type="button"
                          disabled={busyId === order.id}
                          onClick={() => void advance(order, 'confirmed')}
                          className="btn-amber w-full"
                        >
                          {busyId === order.id ? 'Saving…' : 'Confirm order'}
                        </button>
                      ) : null}

                      {order.status === 'confirmed' ? (
                        allItemsReady(order.order_items) ? (
                          <button
                            type="button"
                            disabled={busyId === order.id}
                            onClick={() => void advance(order, 'ready')}
                            className="btn-green w-full"
                          >
                            {busyId === order.id ? 'Saving…' : 'Mark as ready'}
                          </button>
                        ) : (
                          <p className="rounded-xl border border-dashed border-amber-300 bg-amber-50 px-3 py-2 text-center text-xs font-bold text-amber-800">
                            Tick every item Ready first — {order.order_items.filter(i => i.status !== 'ready').length}{' '}
                            still pending.
                          </p>
                        )
                      ) : null}

                      {order.status === 'ready' ? (
                        <p
                          className={`rounded-xl px-3 py-2 text-center text-xs font-bold uppercase ${
                            allItemsReady(order.order_items)
                              ? 'bg-emerald-500 text-white'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {allItemsReady(order.order_items)
                            ? allItemsServed(order.order_items)
                              ? 'Completed — served and ready to bill'
                              : 'Completed — handed to service'
                            : 'Pending — tick every item ready'}
                        </p>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => setCancelling(order)}
                        className="btn-sm w-full rounded-xl border border-red-200 bg-cafe-100 px-3 py-2 text-xs font-bold text-red-700"
                      >
                        Cancel order
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )
        })}

        {ordersQ.data && orders.filter(o => ['new', 'confirmed', 'ready'].includes(o.status)).length === 0 ? (
          <EmptyState title="No open tickets" hint="New orders appear here automatically." />
        ) : null}
      </main>

      {cancelling ? (
        <CancelOrderModal
          order={cancelling}
          onClose={() => setCancelling(null)}
          onDone={() => {
            setCancelling(null)
            ordersQ.reload()
          }}
        />
      ) : null}
    </div>
  )
}
