import { useMemo, useState } from 'react'
import { listMenu, listMenuStock, setMenuStock } from '../../lib/api'
import { useLiveQuery } from '../../lib/live'
import type { MenuStock } from '../../lib/types'
import { money, msg } from '../../lib/utils'
import { ErrorNote, Spinner } from '../../components/UI'

/** Green when there is plenty, amber when low, red when finished. */
function stockTone(remaining: number | null): string {
  if (remaining === null) return 'bg-cafe-100 text-cafe-600'
  if (remaining <= 0) return 'bg-red-100 text-red-700'
  if (remaining <= 2) return 'bg-amber-100 text-amber-900'
  return 'bg-emerald-100 text-emerald-800'
}

function stockText(row: MenuStock): string {
  if (row.stock_qty === null || row.remaining === null) return 'Not counted'
  if (row.remaining <= 0) return `Finished · 0 of ${row.stock_qty}`
  if (row.remaining <= 2) return `Low · ${row.remaining} of ${row.stock_qty} left`
  return `${row.remaining} of ${row.stock_qty} left`
}

/**
 * Service staff set how many snacks were prepared today. The count goes down by
 * itself as orders are taken (and comes back if an order is cancelled), and the
 * same numbers show on the kitchen board, the order screen and the owner
 * dashboard without anyone pressing refresh.
 */
export function DailyStock() {
  const stockQ = useLiveQuery(listMenuStock, [], ['menu_items', 'order_items', 'orders', 'settings'])
  const menuQ = useLiveQuery(listMenu)

  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [newItem, setNewItem] = useState('')
  const [newQty, setNewQty] = useState('10')

  const rows = stockQ.data ?? []
  const snacks = rows.filter(r => r.is_daily_snack)
  const others = useMemo(
    () => rows.filter(r => !r.is_daily_snack),
    [rows]
  )
  const low = snacks.filter(r => r.remaining !== null && r.remaining <= 2)
  const finished = snacks.filter(r => r.remaining !== null && r.remaining <= 0)

  async function save(itemId: string, qty: number | null, snack?: boolean) {
    setBusyId(itemId)
    setError(null)
    try {
      await setMenuStock(itemId, qty, snack)
      stockQ.reload()
      menuQ.reload()
    } catch (e) {
      setError(msg(e))
    } finally {
      setBusyId(null)
    }
  }

  async function addSnack() {
    if (!newItem) {
      setError('Choose an item to add.')
      return
    }
    const qty = Number(newQty)
    if (!Number.isFinite(qty) || qty < 0) {
      setError('Enter how many were prepared today.')
      return
    }
    await save(newItem, Math.round(qty), true)
    setNewItem('')
    setNewQty('10')
  }

  if (stockQ.loading && !stockQ.data) return <Spinner label="Loading snack counts…" />

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-extrabold text-cafe-900">Daily snacks</h1>
          <p className="text-xs font-semibold text-cafe-500">
            Counts go down by themselves as orders are taken.
          </p>
        </div>
        {snacks.length > 0 ? (
          <span className={`pill ${finished.length > 0 ? 'bg-red-100 text-red-700' : low.length > 0 ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800'}`}>
            {finished.length > 0
              ? `${finished.length} finished`
              : low.length > 0
                ? `${low.length} low`
                : 'All in stock'}
          </span>
        ) : null}
      </div>

      <ErrorNote>{error ?? stockQ.error ?? menuQ.error}</ErrorNote>

      {snacks.length === 0 ? (
        <p className="rounded-xl border border-dashed border-cafe-200 px-3 py-6 text-center text-sm font-semibold text-cafe-400">
          No snacks counted yet. Add today’s snacks below.
        </p>
      ) : (
        <ul className="space-y-2">
          {snacks.map(row => (
            <li key={row.item_id} className="card space-y-2 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-extrabold leading-tight">{row.name}</p>
                  <p className="text-xs font-semibold text-cafe-500">
                    {money(row.price)} · {row.sold} sold today
                  </p>
                </div>
                <span className={`pill shrink-0 ${stockTone(row.remaining)}`}>{stockText(row)}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={busyId === row.item_id}
                    onClick={() =>
                      void save(row.item_id, Math.max((row.stock_qty ?? 0) - 1, 0), true)
                    }
                    className="h-10 w-10 rounded-xl border border-cafe-200 text-xl font-bold leading-none text-cafe-700 active:bg-cafe-100"
                    aria-label={`One less ${row.name}`}
                  >
                    −
                  </button>
                  {/* Saved when the field is left, so typing "20" is one save. */}
                  <input
                    key={`${row.item_id}-${row.stock_qty ?? 0}`}
                    className="input w-20 py-2 text-center text-lg font-extrabold"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    defaultValue={row.stock_qty ?? 0}
                    onBlur={e => {
                      const next = Number(e.target.value)
                      if (!Number.isFinite(next)) return
                      const qty = Math.max(Math.round(next), 0)
                      if (qty === (row.stock_qty ?? 0)) return
                      void save(row.item_id, qty, true)
                    }}
                    aria-label={`Prepared today: ${row.name}`}
                  />
                  <button
                    type="button"
                    disabled={busyId === row.item_id}
                    onClick={() => void save(row.item_id, (row.stock_qty ?? 0) + 1, true)}
                    className="h-10 w-10 rounded-xl border border-cafe-200 text-xl font-bold leading-none text-cafe-700 active:bg-cafe-100"
                    aria-label={`One more ${row.name}`}
                  >
                    +
                  </button>
                </div>
                <button
                  type="button"
                  disabled={busyId === row.item_id}
                  onClick={() => void save(row.item_id, null, false)}
                  className="text-[11px] font-bold uppercase text-cafe-500"
                >
                  Stop counting
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="card space-y-2 p-3">
        <p className="text-xs font-extrabold uppercase tracking-wide text-cafe-500">
          Add a snack for today
        </p>
        <div className="flex flex-wrap gap-2">
          <select
            className="input min-w-0 flex-1 py-2 text-sm"
            value={newItem}
            onChange={e => setNewItem(e.target.value)}
            aria-label="Snack to count"
          >
            <option value="">Choose an item…</option>
            {others.map(row => (
              <option key={row.item_id} value={row.item_id}>
                {row.name}
              </option>
            ))}
          </select>
          <input
            className="input w-24 py-2 text-center text-sm font-bold"
            type="number"
            inputMode="numeric"
            min={0}
            value={newQty}
            onChange={e => setNewQty(e.target.value)}
            aria-label="How many prepared today"
          />
          <button
            type="button"
            onClick={() => void addSnack()}
            disabled={busyId !== null}
            className="btn-primary btn-sm"
          >
            Add
          </button>
        </div>
        <p className="text-[11px] font-semibold text-cafe-400">
          Type how many were prepared today. It counts down as staff place orders.
        </p>
      </div>
    </div>
  )
}
