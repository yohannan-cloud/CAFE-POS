import { useState } from 'react'
import { getSettings, listActiveOrders, setEditLineServed, setItemServed } from '../../lib/api'
import { useLiveQuery } from '../../lib/live'
import type { OrderStatus, OrderWithItems } from '../../lib/types'
import { clockTime, minutesAgo, msg, orderNo, tableTitle } from '../../lib/utils'
import { EmptyState, ErrorNote, ParcelBadge, ReadyBadge, Spinner } from '../../components/UI'
import { CancelOrderModal } from '../../components/CancelOrder'
import { OrderedPrintModal } from '../../components/Receipt'
import { EditedItems } from '../../components/EditedItems'
import {
  allItemsServed,
  editLineItemId,
  splitForDisplay,
  withServedFromItems
} from '../../lib/orderChanges'
import { useReadyChime } from './StaffActiveOrders'
import { useAuth } from '../../lib/auth'
import { markOwnItem } from '../../lib/alerts'
import { useControls } from '../../lib/controls'

const SECTIONS: { status: OrderStatus; title: string; hint: string; tone: string }[] = [
  {
    status: 'new',
    title: 'New — not confirmed yet',
    hint: 'The kitchen has not accepted this order yet.',
    tone: 'border-amber-300'
  },
  {
    status: 'confirmed',
    title: 'Confirmed — cooking',
    hint: 'The kitchen has started on this order.',
    tone: 'border-blue-300'
  },
  {
    status: 'ready',
    title: 'Ready — waiting for service',
    hint: 'Collect from the kitchen and serve the customer.',
    tone: 'border-emerald-400'
  }
]

/** Live tracking board: what is cooking and what is waiting to be served. */
export function OrderTrack() {
  const ordersQ = useLiveQuery(listActiveOrders, [], ['orders', 'order_items', 'cafe_tables'])
  const settingsQ = useLiveQuery(getSettings, [], ['settings'])
  const [cancelling, setCancelling] = useState<OrderWithItems | null>(null)
  const [printing, setPrinting] = useState<OrderWithItems | null>(null)

  const { profile } = useAuth()
  const { alertsOn, accessOn } = useControls()
  const [itemBusy, setItemBusy] = useState<string | null>(null)
  const [editBusy, setEditBusy] = useState<string | null>(null)
  const [itemError, setItemError] = useState<string | null>(null)

  async function toggleServed(orderId: string, itemId: string, served: boolean) {
    setItemBusy(itemId)
    setItemError(null)
    // Serving a plate on this phone should not banner this phone itself.
    markOwnItem(orderId, itemId)
    try {
      await setItemServed(itemId, served)
      ordersQ.reload()
    } catch (e) {
      setItemError(msg(e))
    } finally {
      setItemBusy(null)
    }
  }

  async function toggleEditLine(
    order: OrderWithItems,
    bucket: 'added' | 'increased',
    index: number,
    served: boolean
  ) {
    const key = `${order.id}:${bucket}:${index}`
    const itemId = editLineItemId(order.order_items, order.edit_changes, bucket, index)
    setEditBusy(key)
    setItemError(null)
    if (itemId) markOwnItem(order.id, itemId)
    try {
      // The edited summary and the main list are the same order item. Ticking
      // here updates that item, so every count and every screen agrees.
      if (itemId) await setItemServed(itemId, served)
      else await setEditLineServed(order.id, bucket, index, served)
      ordersQ.reload()
    } catch (e) {
      setItemError(msg(e))
    } finally {
      setEditBusy(null)
    }
  }
  const orders = ordersQ.data ?? []
  const ready = orders.filter(o => o.status === 'ready')
  const canRing = profile ? alertsOn(profile.role) && accessOn(profile.role) : true
  useReadyChime(ready.length, canRing)

  if (ordersQ.loading && !ordersQ.data) return <Spinner label="Loading order track…" />

  const counts = {
    new: orders.filter(o => o.status === 'new').length,
    confirmed: orders.filter(o => o.status === 'confirmed').length,
    ready: ready.length
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-xl font-extrabold text-cafe-900">Order track</h1>
          <p className="text-xs font-semibold text-cafe-500">
            Follow every order from the kitchen to the table.
          </p>
        </div>
        <div className="flex gap-1.5">
          <span className="pill bg-amber-100 text-amber-800">{counts.new} new</span>
          <span className="pill bg-blue-100 text-blue-800">{counts.confirmed} cooking</span>
          <span className="pill bg-emerald-100 text-emerald-800">{counts.ready} ready</span>
        </div>
      </div>

      <ErrorNote>{itemError ?? ordersQ.error}</ErrorNote>

      {orders.filter(o => ['new', 'confirmed', 'ready'].includes(o.status)).length === 0 ? (
        <EmptyState title="Nothing to track" hint="Orders appear here the moment they are sent." />
      ) : null}

      {SECTIONS.map(section => {
        const tickets = orders
          .filter(o => o.status === section.status)
          .sort((a, b) => a.created_at.localeCompare(b.created_at))
        if (tickets.length === 0) return null

        return (
          <section key={section.status} className="space-y-2">
            <div className="flex items-baseline gap-2">
              <h2 className="text-sm font-extrabold uppercase tracking-wide text-cafe-600">
                {section.title}
              </h2>
              <span className="pill bg-cafe-100 text-cafe-600">{tickets.length}</span>
            </div>
            <p className="text-[11px] font-semibold text-cafe-400">{section.hint}</p>

            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                        {orderNo(order.order_number)} · {clockTime(order.created_at)} ·{' '}
                        {minutesAgo(order.created_at)} min
                      </p>
                    </div>
                    {allItemsServed(order.order_items) ? (
                      <span className="pill bg-emerald-500 text-white">Completed</span>
                    ) : (
                      <span className="pill bg-amber-100 text-amber-800">
                        Pending{' '}
                        {order.order_items.length - order.order_items.filter(i => i.served).length}/
                        {order.order_items.length}
                      </span>
                    )}
                  </div>

                  {(() => {
                    const { original } = splitForDisplay(order.order_items, order.edit_changes)
                    return (
                  <ul className="space-y-1 text-sm font-semibold text-cafe-700">
                    {original.map(item => (
                      <li key={item.id}>
                        <label className="flex cursor-pointer items-start gap-2">
                          <input
                            type="checkbox"
                            className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600"
                            checked={item.served}
                            disabled={itemBusy === item.id}
                            onChange={e => void toggleServed(order.id, item.id, e.target.checked)}
                          />
                          <span className={item.served ? 'text-cafe-400 line-through' : ''}>
                            <span className="font-extrabold">{item.originalQty}×</span> {item.name}
                            {item.note ? (
                              <span className="block text-xs font-bold text-amber-700">
                                ↳ {item.note}
                              </span>
                            ) : null}
                          </span>
                          {item.parcel ? <ParcelBadge className="shrink-0" /> : null}
                          {item.status === 'ready' ? <ReadyBadge className="shrink-0" /> : null}
                          <span
                            className={`ml-auto pill shrink-0 ${
                              item.served
                                ? 'bg-emerald-500 text-white'
                                : 'border border-cafe-300 bg-cafe-100 text-cafe-500'
                            }`}
                          >
                            {item.served ? 'Served ✓' : 'Tap to serve'}
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                    )
                  })()}

                  {order.edit_changes ? (
                    <EditedItems
                      changes={withServedFromItems(order.order_items, order.edit_changes)}
                      orderId={order.id}
                      busy={editBusy}
                      parcelNames={
                        new Set(
                          order.order_items
                            .filter(i => i.parcel)
                            .map(i => i.name.trim().toLowerCase())
                        )
                      }
                      onToggle={(bucket, index, served) =>
                        void toggleEditLine(order, bucket, index, served)
                      }
                    />
                  ) : null}

                  {allItemsServed(order.order_items) ? (
                    <p className="rounded-lg bg-emerald-500 px-2 py-1.5 text-center text-xs font-extrabold uppercase tracking-wide text-white">
                      Completed — ready to bill
                    </p>
                  ) : order.status === 'ready' ? (
                    <p className="rounded-lg bg-emerald-50 px-2 py-1.5 text-center text-xs font-extrabold uppercase tracking-wide text-emerald-800">
                      Ready — waiting for service
                    </p>
                  ) : null}

                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setPrinting(order)}
                      className="btn-ghost btn-sm"
                    >
                      Print
                    </button>
                    <button
                      type="button"
                      onClick={() => setCancelling(order)}
                      className="btn-sm rounded-xl border border-red-200 bg-cafe-100 px-3 py-2 text-xs font-bold text-red-700"
                    >
                      Cancel
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )
      })}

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

      {printing && settingsQ.data ? (
        <OrderedPrintModal
          order={printing}
          settings={settingsQ.data}
          onClose={() => setPrinting(null)}
        />
      ) : null}
    </div>
  )
}
