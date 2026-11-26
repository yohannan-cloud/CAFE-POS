import { useEffect, useRef, useState } from 'react'
import {
  getSettings,
  listActiveOrders,
  setEditLineServed,
  setItemParcel,
  setItemServed
} from '../../lib/api'
import { useLiveQuery } from '../../lib/live'
import type { OrderWithItems } from '../../lib/types'
import { chime, clockTime, minutesAgo, money, msg, orderNo, tableTitle } from '../../lib/utils'
import { EmptyState, ErrorNote, Modal, ParcelBadge, Spinner } from '../../components/UI'
import { OrderComposer } from '../../components/OrderComposer'
import { CancelOrderModal } from '../../components/CancelOrder'
import { ChangeTableModal } from '../../components/ChangeTable'
import { OrderedPrintModal } from '../../components/Receipt'
import { EditedItems } from '../../components/EditedItems'
import {
  allItemsServed,
  editLineItemId,
  splitForDisplay,
  withServedFromItems
} from '../../lib/orderChanges'
import { markOwnItem } from '../../lib/alerts'

const ACTIVE = ['new', 'confirmed', 'ready']

export function StaffActiveOrders() {
  const ordersQ = useLiveQuery(listActiveOrders, [], ['orders', 'order_items', 'cafe_tables'])
  const settingsQ = useLiveQuery(getSettings, [], ['settings'])
  const [editing, setEditing] = useState<OrderWithItems | null>(null)
  const [cancelling, setCancelling] = useState<OrderWithItems | null>(null)
  const [printing, setPrinting] = useState<OrderWithItems | null>(null)
  const [changingTable, setChangingTable] = useState<OrderWithItems | null>(null)
  const [itemBusy, setItemBusy] = useState<string | null>(null)
  const [editBusy, setEditBusy] = useState<string | null>(null)
  const [parcelBusy, setParcelBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function toggleItem(orderId: string, itemId: string, served: boolean) {
    setItemBusy(itemId)
    setError(null)
    // Serving a plate on this phone should not banner this phone itself.
    markOwnItem(orderId, itemId)
    try {
      await setItemServed(itemId, served)
      ordersQ.reload()
    } catch (e) {
      setError(msg(e))
    } finally {
      setItemBusy(null)
    }
  }

  async function toggleParcel(itemId: string, parcel: boolean) {
    setParcelBusy(itemId)
    setError(null)
    try {
      await setItemParcel(itemId, parcel)
      ordersQ.reload()
    } catch (e) {
      setError(msg(e))
    } finally {
      setParcelBusy(null)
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
    setError(null)
    if (itemId) markOwnItem(order.id, itemId)
    try {
      // Same order item as the main list, so served counts stay identical.
      if (itemId) await setItemServed(itemId, served)
      else await setEditLineServed(order.id, bucket, index, served)
      ordersQ.reload()
    } catch (e) {
      setError(msg(e))
    } finally {
      setEditBusy(null)
    }
  }

  if (ordersQ.loading && !ordersQ.data) return <Spinner label="Loading orders…" />

  const orders = (ordersQ.data ?? [])
    .filter(o => ACTIVE.includes(o.status))
    .sort((a, b) => a.created_at.localeCompare(b.created_at))

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
          <h1 className="text-xl font-extrabold text-cafe-900">Active orders</h1>
        </div>
        <span className="pill bg-emerald-500/15 text-emerald-300">{orders.length} open</span>
      </div>

      <ErrorNote>{error ?? ordersQ.error}</ErrorNote>

      {orders.length === 0 ? (
        <EmptyState title="No active orders" hint="New orders will appear here instantly." />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {orders.map(order => {
            const age = minutesAgo(order.created_at)
            return (
              <li key={order.id} className="card flex flex-col gap-2 p-3">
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
                    {allItemsServed(order.order_items) ? (
                      <span className="pill bg-emerald-500 text-white">Completed</span>
                    ) : (
                      <span className="pill bg-amber-100 text-amber-800">
                        Pending{' '}
                        {order.order_items.length - order.order_items.filter(i => i.served).length}/
                        {order.order_items.length}
                      </span>
                    )}
                    <p className="mt-1 text-[11px] font-semibold text-cafe-400">
                      {clockTime(order.created_at)} · {age} min
                    </p>
                  </div>
                </div>

                {(() => {
                  const { original } = splitForDisplay(order.order_items, order.edit_changes)
                  return (
                <ul className="space-y-1 border-y border-cafe-100 py-2 text-sm">
                  {original.map(item => (
                    <li key={item.id}>
                      <div className="flex items-start gap-2">
                        <span
                          className={`min-w-0 ${
                            item.served ? 'text-cafe-400 line-through' : ''
                          }`}
                        >
                          <span className="font-bold">{item.originalQty}×</span> {item.name}
                          {item.parcel ? (
                            <ParcelBadge className="ml-1 align-middle" />
                          ) : null}
                        </span>
                        <div className="ml-auto flex shrink-0 flex-col items-end gap-1">
                          <span className="text-xs font-semibold text-cafe-600">
                            {money(item.price * item.originalQty)}
                          </span>
                          <label
                            className={`flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-extrabold uppercase ${
                              item.served
                                ? 'border-emerald-400 bg-emerald-500 text-white'
                                : 'border-cafe-300 text-cafe-500'
                            }`}
                          >
                            <input
                              type="checkbox"
                              className="h-4 w-4 accent-emerald-600"
                              checked={item.served}
                              disabled={itemBusy === item.id}
                              onChange={e => void toggleItem(order.id, item.id, e.target.checked)}
                            />
                            Served
                          </label>
                        </div>
                      </div>
                      {order.order_type === 'dine_in' ? (
                        <button
                          type="button"
                          disabled={parcelBusy === item.id}
                          onClick={() => void toggleParcel(item.id, !item.parcel)}
                          className={`mt-1 ml-6 rounded-lg border px-2 py-0.5 text-[10px] font-bold uppercase ${
                            item.parcel
                              ? 'border-gold-500 bg-gold-400 text-[#0b0b0d]'
                              : 'border-cafe-300 text-cafe-400'
                          }`}
                        >
                          {item.parcel ? 'Parcel ✓' : 'Mark parcel'}
                        </button>
                      ) : null}
                      {item.note ? (
                        <p className="pl-6 text-xs font-semibold text-amber-700">
                          Note: {item.note}
                        </p>
                      ) : null}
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

                {order.note ? (
                  <p className="rounded-lg bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800">
                    Order note: {order.note}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-base font-extrabold">{money(order.total)}</span>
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
                      onClick={() => setEditing(order)}
                      className="btn-ghost btn-sm"
                    >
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
                    <button
                      type="button"
                      onClick={() => setCancelling(order)}
                      className="btn-sm rounded-xl border border-red-200 bg-cafe-100 px-3 py-2 text-xs font-bold text-red-700"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {editing ? (
        <Modal
          title={`Edit order ${orderNo(editing.order_number)}`}
          subtitle="Changes are sent back to the kitchen for confirmation."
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

      {changingTable ? (
        <ChangeTableModal
          order={changingTable}
          onClose={() => setChangingTable(null)}
          onDone={() => {
            setChangingTable(null)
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

/** Chimes on this phone when a ready count goes up (service staff). */
export function useReadyChime(readyCount: number, enabled = true) {
  const previous = useRef<number | null>(null)
  useEffect(() => {
    if (enabled && previous.current !== null && readyCount > previous.current) chime()
    previous.current = readyCount
  }, [readyCount, enabled])
}
