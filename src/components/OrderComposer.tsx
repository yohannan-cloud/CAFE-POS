import { useMemo, useRef, useState } from 'react'
import {
  createOrder,
  getOrder,
  getSettings,
  listCategories,
  listMenu,
  listMenuStock,
  listTables,
  setItemParcel,
  updateOrder
} from '../lib/api'
import { useLiveQuery } from '../lib/live'
import type { MenuItem, OrderWithItems, OrderType } from '../lib/types'
import { isConflict, money, msg, orderNo, tableTitle } from '../lib/utils'
import { itemsSummary, notifyEvent } from '../lib/push'
import { markOwnAction } from '../lib/alerts'
import {
  adjustmentLines,
  changesHeadline,
  diffOrderItems,
  highlightLines
} from '../lib/orderChanges'
import { ErrorNote, Spinner } from './UI'

interface Line {
  key: string
  id?: string
  menu_item_id: string
  name: string
  price: number
  quantity: number
  note: string
  parcel: boolean
}

export function OrderComposer({
  order,
  onSaved,
  wizard = false
}: {
  order?: OrderWithItems | null
  onSaved: () => void
  /** Service taker: tables first, then the menu for that table. */
  wizard?: boolean
}) {
  const editing = Boolean(order)
  const menuQ = useLiveQuery(listMenu)
  const catQ = useLiveQuery(listCategories)
  const tableQ = useLiveQuery(listTables)
  // Today's snack counts (0023) and the parcel charge the owner set.
  const stockQ = useLiveQuery(listMenuStock, [], ['menu_items', 'order_items', 'orders'])
  const settingsQ = useLiveQuery(getSettings, [], ['settings'])
  const parcelUnit = settingsQ.data?.parcel_charge ?? 5

  const [orderType, setOrderType] = useState<OrderType>(order?.order_type ?? 'dine_in')
  const [tableId, setTableId] = useState<number | null>(order?.table_id ?? null)
  const [orderNote, setOrderNote] = useState(order?.note ?? '')
  const [lines, setLines] = useState<Line[]>(() =>
    order
      ? order.order_items.map(i => ({
          key: i.id,
          id: i.id,
          menu_item_id: i.menu_item_id ?? '',
          name: i.name,
          price: i.price,
          quantity: i.quantity,
          note: i.note ?? '',
          parcel: i.parcel
        }))
      : []
  )
  const [activeCat, setActiveCat] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Service only: step 1 is the table board, step 2 is that table's menu.
  const [step, setStep] = useState<'table' | 'menu'>('table')

  // Stable per-composer token: a retried submit can never duplicate the order.
  const clientToken = useRef<string>(crypto.randomUUID())
  const cartRef = useRef<HTMLDivElement | null>(null)

  const categories = useMemo(() => (catQ.data ?? []).filter(c => c.is_active), [catQ.data])
  const items = menuQ.data ?? []
  const tables = tableQ.data ?? []
  const currentCat = activeCat ?? categories[0]?.id ?? null

  // A table is \"active\" while an order on it is still open.
  const selectedTable = tables.find(t => t.id === tableId) ?? null
  const selectedIsThisOrder = Boolean(order && order.table_id === tableId)
  const showOccupiedNote = selectedTable?.status === 'occupied' && !selectedIsThisOrder

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    const base = items.filter(i => i.is_active)
    if (q) return base.filter(i => i.name.toLowerCase().includes(q))
    return base.filter(i => i.category_id === currentCat)
  }, [items, currentCat, search])

  const totalQty = lines.reduce((sum, l) => sum + l.quantity, 0)
  const subtotal = lines.reduce((sum, l) => sum + l.price * l.quantity, 0)

  // How many of each snack are still available today (null = not counted) and
  // how many parcels this order has - the database adds the parcel money.
  const remaining = useMemo(() => {
    const map = new Map<string, number | null>()
    for (const row of stockQ.data ?? []) map.set(row.item_id, row.remaining)
    return map
  }, [stockQ.data])
  const parcelCount =
    orderType === 'dine_in' ? lines.filter(l => l.parcel).reduce((n, l) => n + l.quantity, 0) : 0
  const parcelTotal = parcelCount * parcelUnit

  function itemLeft(item: MenuItem): number | null {
    return remaining.get(item.id) ?? null
  }

  function addItem(item: MenuItem) {
    if (item.is_sold_out) return
    const left = itemLeft(item)
    if (left !== null && left <= 0) {
      setError(`${item.name} is finished for today.`)
      return
    }
    setError(null)
    // Once the kitchen has accepted the order, an extra plate of the same dish
    // is a new line: it must keep its own Ready and Served ticks instead of
    // hiding inside the old, already-cooked line.
    const started = editing && order ? order.status !== 'new' : false
    setLines(prev => {
      const index = started
        ? -1
        : prev.findIndex(l => l.menu_item_id === item.id && l.note.trim() === '')
      if (index >= 0) {
        const copy = [...prev]
        copy[index] = { ...copy[index], quantity: copy[index].quantity + 1 }
        return copy
      }
      return [
        ...prev,
        {
          key: crypto.randomUUID(),
          menu_item_id: item.id,
          name: item.name,
          price: item.price,
          quantity: 1,
          note: '',
          parcel: false
        }
      ]
    })
  }

  function changeQty(key: string, delta: number) {
    setLines(prev =>
      prev.flatMap(l =>
        l.key === key
          ? l.quantity + delta <= 0
            ? []
            : [{ ...l, quantity: l.quantity + delta }]
          : [l]
      )
    )
  }

  /**
   * Parcel is saved on the item row (0018), so it is applied after the order
   * itself is saved. A newly added line is matched to its fresh row by menu
   * item and note.
   */
  async function applyParcels(savedId: string) {
    try {
      const before = new Map((order?.order_items ?? []).map(i => [i.id, i.parcel]))
      for (const line of lines) {
        if (!line.id) continue
        const was = before.get(line.id) ?? false
        if (line.parcel !== was) await setItemParcel(line.id, line.parcel)
      }

      const freshParcelLines = orderType === 'dine_in' ? lines.filter(l => !l.id && l.parcel) : []
      if (freshParcelLines.length === 0) return
      const fresh = await getOrder(savedId)
      const pool = [...(fresh?.order_items ?? [])]
      const known = new Set(lines.map(l => l.id).filter((id): id is string => Boolean(id)))
      for (const line of freshParcelLines) {
        let index = pool.findIndex(
          i =>
            !known.has(i.id) &&
            i.menu_item_id === line.menu_item_id &&
            (i.note ?? '') === (line.note.trim() || null)
        )
        if (index < 0) {
          // Older create_order versions can drop the note; match the name.
          index = pool.findIndex(
            i =>
              !known.has(i.id) &&
              i.name.trim().toLowerCase() === line.name.trim().toLowerCase()
          )
        }
        if (index >= 0) {
          const row = pool.splice(index, 1)[0]
          await setItemParcel(row.id, true)
        }
      }
    } catch {
      // The order is already saved; a parcel tick can still be set from Active orders.
    }
  }

  async function submit() {
    if (busy) return
    setError(null)
    if (lines.length === 0) {
      setError('Add at least one item to the order.')
      return
    }
    if (orderType === 'dine_in' && !tableId) {
      setError('Choose a table, or switch the order to Takeaway.')
      return
    }
    setBusy(true)
    try {
      const payload = lines.map(l => ({
        id: l.id,
        menu_item_id: l.menu_item_id,
        quantity: l.quantity,
        note: l.note.trim() || null
      }))
      if (editing && order) {
        // This phone made the change: it never alerts itself.
        markOwnAction(order.id)
        const savedChanges = await updateOrder(
          order.id,
          order.version,
          payload,
          orderNote,
          orderType === 'takeaway' ? null : tableId,
          orderType
        )
        await applyParcels(order.id)
        // An edit puts the order back in the kitchen's \"New orders\" list, so
        // the kitchen phones are rung again - this time with what actually
        // changed (added / extra plates), which is what the cook needs. The
        // database compares the order for us (0014); an older database gets
        // the same comparison from the order that was open here.
        const changes =
          savedChanges ??
          diffOrderItems(
            order.order_items,
            lines.map(l => ({ id: l.id, name: l.name, quantity: l.quantity }))
          )
        const highlights = highlightLines(changes)
        const adjustments = adjustmentLines(changes)
        const where =
          orderType === 'takeaway'
            ? 'TAKEAWAY'
            : tableTitle({
                order_type: orderType,
                table_label: selectedTable?.label ?? order.table_label
              })
        void notifyEvent('order_edit', {
          title: `Order updated · ${where}`,
          body: `${changesHeadline(changes)} · ${orderNo(order.order_number)} changed, please re-check.`,
          items: [...highlights, ...adjustments],
          url: '/kitchen',
          tag: `edit-${order.id}`,
          orderId: order.id
        })
      } else {
        const created = await createOrder({
          client_token: clientToken.current,
          order_type: orderType,
          table_id: orderType === 'takeaway' ? null : tableId,
          note: orderNote,
          items: payload
        })
        markOwnAction(created.id)
        await applyParcels(created.id)
        // Ring the kitchen phones that turned alerts on. The item list comes
        // from what was just submitted (not from the saved order, which comes
        // back without its lines): that is why alerts used to say \"0 items\".
        const ordered = lines.map(l => ({ quantity: l.quantity, name: l.name }))
        void notifyEvent('order_new', {
          title: `New order · ${tableTitle(created)}`,
          body: `${itemsSummary(ordered)} · ${orderNo(created.order_number)}`,
          items: ordered.map(l => `${l.quantity}x ${l.name}`),
          url: '/kitchen',
          tag: `new-${created.id}`,
          orderId: created.id
        })
      }
      // A new order starts again at the table board.
      setStep('table')
      onSaved()
    } catch (e) {
      setError(
        isConflict(e)
          ? 'Someone else changed this order a moment ago. Close it, reopen it, then try again.'
          : msg(e)
      )
    } finally {
      setBusy(false)
    }
  }

  if (menuQ.loading && !menuQ.data) return <Spinner label="Loading menu…" />

  const shortLabel = (label: string) =>
    /^table\s*[0-9]+$/i.test(label.trim()) ? label.trim().replace(/^table\s*/i, '') : label

  /* ---------------- Step 1 (service): tables only, no menu ---------------- */
  if (wizard && step === 'table') {
    return (
      <div className="space-y-4">
        <div className="card border-t-2 border-t-emerald-500 p-4">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-emerald-400">
            Step 1 of 2
          </p>
          <h2 className="mt-1 text-2xl font-extrabold leading-tight text-cafe-900">
            Choose a table
          </h2>
          <p className="mt-1 text-sm font-semibold text-cafe-400">
            Tap the table you are serving — its menu opens next.
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => {
                setOrderType('dine_in')
                setError(null)
              }}
              className={`rounded-xl px-3 py-2 text-xs font-extrabold uppercase tracking-wide ${
                orderType === 'dine_in'
                  ? 'bg-gold-400 text-[#0b0b0d]'
                  : 'border border-cafe-300 bg-cafe-100 text-cafe-600'
              }`}
            >
              Dine in
            </button>
            <button
              type="button"
              onClick={() => {
                setOrderType('takeaway')
                setTableId(null)
                setStep('menu')
              }}
              className="rounded-xl border border-cafe-300 bg-cafe-100 px-3 py-2 text-xs font-extrabold uppercase tracking-wide text-cafe-600"
            >
              Takeaway →
            </button>
          </div>
        </div>

        <ErrorNote>{error}</ErrorNote>

        {tables.length === 0 ? (
          <p className="rounded-xl border border-dashed border-cafe-200 px-3 py-6 text-center text-sm font-semibold text-cafe-400">
            No tables yet. Add tables in the owner dashboard, or use Takeaway.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {tables.map(t => {
              const occupied = t.status === 'occupied'
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setOrderType('dine_in')
                    setTableId(t.id)
                    setError(null)
                    setStep('menu')
                  }}
                  className={`card flex min-w-0 flex-col items-center justify-center gap-1 px-2 py-5 active:scale-[0.98] ${
                    occupied
                      ? 'border-amber-400 bg-amber-400/10'
                      : 'border-emerald-500/40 bg-emerald-500/5'
                  }`}
                >
                  <span
                    className={`text-[10px] font-extrabold uppercase tracking-[0.16em] ${
                      occupied ? 'text-amber-700' : 'text-emerald-600'
                    }`}
                  >
                    {occupied ? 'Guests seated' : 'Available'}
                  </span>
                  <span className="max-w-full truncate text-3xl font-extrabold leading-none text-cafe-900">
                    {shortLabel(t.label)}
                  </span>
                  <span className="max-w-full truncate text-[11px] font-semibold text-cafe-400">
                    {occupied ? 'Open order' : t.label}
                  </span>
                </button>
              )
            })}
          </div>
        )}

        <p className="text-center text-[11px] font-semibold text-cafe-400">
          Amber tables already have an open order — a second order joins that table.
        </p>
      </div>
    )
  }

  const cart = (
    <div className="space-y-3">
      {lines.length === 0 ? (
        <p className="rounded-xl border border-dashed border-cafe-200 px-3 py-6 text-center text-sm text-cafe-400">
          Tap items to add them to the order.
        </p>
      ) : (
        <ul className="space-y-3">
          {lines.map(line => (
            <li key={line.key} className="rounded-xl border border-cafe-100 bg-cafe-100 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold leading-tight">{line.name}</p>
                  <p className="text-xs font-semibold text-cafe-500">
                    {money(line.price)} each
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => changeQty(line.key, -1)}
                    className="h-8 w-8 rounded-lg border border-cafe-200 text-lg font-bold leading-none text-cafe-700"
                    aria-label={`Reduce ${line.name}`}
                  >
                    −
                  </button>
                  <span className="w-7 text-center text-sm font-bold">{line.quantity}</span>
                  <button
                    type="button"
                    onClick={() => changeQty(line.key, 1)}
                    className="h-8 w-8 rounded-lg border border-cafe-200 text-lg font-bold leading-none text-cafe-700"
                    aria-label={`Add one more ${line.name}`}
                  >
                    +
                  </button>
                </div>
              </div>
              <input
                className="input mt-2 py-1.5 text-sm"
                placeholder="Special instruction (e.g. no sugar, extra spicy)"
                value={line.note}
                onChange={e =>
                  setLines(prev =>
                    prev.map(l => (l.key === line.key ? { ...l, note: e.target.value } : l))
                  )
                }
              />
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-sm font-bold">{money(line.price * line.quantity)}</span>
                <div className="flex items-center gap-2">
                  {orderType === 'dine_in' ? (
                    <button
                      type="button"
                      onClick={() =>
                        setLines(prev =>
                          prev.map(l =>
                            l.key === line.key ? { ...l, parcel: !l.parcel } : l
                          )
                        )
                      }
                      className={`rounded-lg border px-2 py-1 text-[10px] font-bold uppercase ${
                        line.parcel
                          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700'
                          : 'border-cafe-300 text-cafe-500'
                      }`}
                    >
                      {line.parcel ? `Parcel ✓ +${money(parcelUnit)}` : `Parcel +${money(parcelUnit)}`}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setLines(prev => prev.filter(l => l.key !== line.key))}
                    className="text-xs font-bold uppercase text-red-600"
                  >
                    Remove
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div>
        <span className="label">Order note (optional)</span>
        <textarea
          className="input min-h-[64px]"
          placeholder="e.g. serve together, birthday candle…"
          value={orderNote}
          onChange={e => setOrderNote(e.target.value)}
        />
      </div>

      <div className="flex items-center justify-between border-t border-cafe-100 pt-3">
        <div>
          <p className="text-xs font-bold uppercase text-cafe-500">
            {totalQty} item{totalQty === 1 ? '' : 's'}
          </p>
          <p className="text-2xl font-extrabold">{money(subtotal + parcelTotal)}</p>
        </div>
        <span className="text-xs font-semibold text-cafe-400">before tax</span>
      </div>

      {parcelTotal > 0 ? (
        <p className="flex items-center justify-between rounded-lg bg-gold-400/10 px-3 py-1.5 text-xs font-bold text-gold-200">
          <span>
            Parcel {parcelCount} × {money(parcelUnit)}
          </span>
          <span>{money(parcelTotal)}</span>
        </p>
      ) : null}

      <ErrorNote>{error}</ErrorNote>

      <button
        type="button"
        onClick={() => void submit()}
        disabled={busy}
        className="btn-green w-full py-4 text-base"
      >
        {busy ? 'Saving…' : editing ? 'Save changes' : 'Submit order'}
      </button>
      {editing ? (
        <p className="text-center text-xs text-cafe-500">
          Saving sends the updated order back to the kitchen.
        </p>
      ) : null}
    </div>
  )

  return (
    <div className="space-y-4">
      {editing && order ? (
        <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
          Editing order {orderNo(order.order_number)}
        </div>
      ) : null}

      {wizard ? (
        <div className="card flex flex-wrap items-center justify-between gap-3 border-emerald-500/40 bg-emerald-500/5 p-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setStep('table')}
              className="btn-ghost btn-sm shrink-0 whitespace-nowrap"
            >
              ← Back
            </button>
            <div className="min-w-0">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-emerald-400">
                Step 2 of 2 · Menu
              </p>
              <p className="truncate text-xl font-extrabold leading-tight text-cafe-900">
                {orderType === 'takeaway'
                  ? 'Takeaway'
                  : tableTitle({
                      order_type: orderType,
                      table_label: selectedTable?.label ?? null
                    })}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setStep('table')}
            className="btn-sm shrink-0 rounded-xl border border-emerald-500/50 bg-emerald-500/10 px-3 py-2 text-xs font-extrabold text-emerald-700"
          >
            {orderType === 'takeaway' ? 'Change type' : 'Change table'}
          </button>
        </div>
      ) : null}

      {/* `grid-cols-1` is `minmax(0,1fr)`: without it the mobile column is sized
          by its widest child and pushes every card off the screen edge. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-4">
          {!wizard ? (
            <section className="card p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-cafe-500">
                  Table{tables.length > 0 ? ` · all ${tables.length}` : ''}
                </h3>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setOrderType('dine_in')}
                    className={`btn-sm rounded-lg px-3 py-1.5 text-xs font-bold ${
                      orderType === 'dine_in'
                        ? 'bg-gold-400 text-[#0b0b0d]'
                        : 'border border-cafe-200 bg-cafe-100 text-cafe-700'
                    }`}
                  >
                    Dine in
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOrderType('takeaway')
                      setTableId(null)
                    }}
                    className={`btn-sm rounded-lg px-3 py-1.5 text-xs font-bold ${
                      orderType === 'takeaway'
                        ? 'bg-gold-400 text-[#0b0b0d]'
                        : 'border border-cafe-200 bg-cafe-100 text-cafe-700'
                    }`}
                  >
                    Takeaway
                  </button>
                </div>
              </div>

              {orderType === 'dine_in' ? (
                <>
                  <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
                    {tables.map(t => {
                      const selected = tableId === t.id
                      const occupied = t.status === 'occupied'
                      const short = shortLabel(t.label)
                      return (
                        <button
                          key={t.id}
                          type="button"
                          title={t.label}
                          aria-label={`${t.label}${occupied ? ' — guests seated' : ''}`}
                          onClick={() => {
                            setTableId(t.id)
                            setError(null)
                          }}
                          className={`flex min-w-0 flex-col items-center justify-center rounded-xl border px-1 py-2 leading-none ${
                            selected
                              ? 'border-gold-500 bg-gold-400 text-[#0b0b0d]'
                              : occupied
                                ? 'border-amber-400 bg-amber-50 text-amber-900'
                                : 'border-cafe-200 bg-cafe-100 text-cafe-800'
                          }`}
                        >
                          <span
                            className={`block max-w-full truncate text-[10px] font-bold uppercase ${
                              selected ? 'text-[#3d2d00]' : occupied ? 'text-amber-700' : 'opacity-70'
                            }`}
                          >
                            {occupied ? 'Active' : 'Table'}
                          </span>
                          <span className="mt-1 block max-w-full truncate text-base font-extrabold">
                            {short}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                  <p className="mt-2 flex items-center gap-1.5 text-[11px] font-semibold text-cafe-400">
                    <span className="inline-block h-2 w-2 rounded-full bg-amber-400" />
                    Amber tables have guests seated (an order is still open).
                  </p>
                  {showOccupiedNote && selectedTable ? (
                    <p className="mt-2 rounded-lg bg-amber-50 px-2 py-1.5 text-xs font-semibold text-amber-900">
                      {selectedTable.label} is already active. This order will be added to the same
                      table.
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="rounded-xl bg-cafe-50 px-3 py-3 text-sm font-semibold text-cafe-600">
                  Takeaway order — no table needed.
                </p>
              )}
            </section>
          ) : null}

          <section className="card p-3">
            <div className="no-scrollbar mb-2 flex gap-2 overflow-x-auto pb-1">
              {categories.map(c => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setActiveCat(c.id)
                    setSearch('')
                  }}
                  className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-bold ${
                    !search && currentCat === c.id
                      ? 'bg-gold-400 text-[#0b0b0d]'
                      : 'bg-cafe-50 text-cafe-700'
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>
            <input
              className="input mb-3 py-2 text-sm"
              placeholder="Search the menu…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {visibleItems.map(item => (
                <button
                  key={item.id}
                  type="button"
                  disabled={
                    item.is_sold_out ||
                    (itemLeft(item) !== null && (itemLeft(item) as number) <= 0)
                  }
                  onClick={() => addItem(item)}
                  className="overflow-hidden rounded-xl border border-cafe-100 bg-cafe-100 text-left transition hover:border-cafe-300 disabled:opacity-50"
                >
                  {item.image_url ? (
                    <img
                      src={item.image_url}
                      alt={item.name}
                      loading="lazy"
                      className="h-20 w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-20 w-full items-center justify-center bg-cafe-50 text-2xl font-black text-cafe-300">
                      {item.name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="p-2">
                    <p className="line-clamp-2 text-sm font-bold leading-tight">{item.name}</p>
                    <p className="mt-1 text-xs font-bold text-cafe-600">{money(item.price)}</p>
                    {item.is_sold_out ? (
                      <p className="text-[10px] font-bold uppercase text-red-600">Sold out</p>
                    ) : itemLeft(item) === null ? null : (itemLeft(item) as number) <= 0 ? (
                      <p className="text-[10px] font-bold uppercase text-red-600">Finished today</p>
                    ) : (itemLeft(item) as number) <= 2 ? (
                      <p className="text-[10px] font-bold uppercase text-amber-700">
                        Only {itemLeft(item)} left
                      </p>
                    ) : (
                      <p className="text-[10px] font-bold uppercase text-cafe-400">
                        {itemLeft(item)} left
                      </p>
                    )}
                  </div>
                </button>
              ))}
            </div>
            {visibleItems.length === 0 ? (
              <p className="py-6 text-center text-sm text-cafe-400">No items found.</p>
            ) : null}
          </section>
        </div>

        <aside
          ref={cartRef}
          className="card h-fit min-w-0 p-3 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto"
        >
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-cafe-500">
            Current order
          </h3>
          {cart}
        </aside>
      </div>

      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 px-4 lg:hidden">
        <button
          type="button"
          onClick={() => cartRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          className="flex w-full items-center justify-between rounded-2xl bg-gold-400 px-4 py-3 text-[#0b0b0d] shadow-lg"
        >
          <span className="text-sm font-bold">
            {totalQty} item{totalQty === 1 ? '' : 's'} · {money(subtotal + parcelTotal)}
          </span>
          <span className="text-xs font-bold uppercase">View cart</span>
        </button>
      </div>
    </div>
  )
}
