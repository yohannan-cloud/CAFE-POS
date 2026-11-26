import { useState } from 'react'
import { changeOrderTable, listTables } from '../lib/api'
import { useLiveQuery } from '../lib/live'
import type { OrderWithItems } from '../lib/types'
import { isConflict, msg, orderNo, tableTitle } from '../lib/utils'
import { ErrorNote, Modal, Spinner } from './UI'

/**
 * Move an open dine-in order to another table. The order, its items, its
 * kitchen status and its total stay exactly as they are; only the table
 * changes, and the old table is freed on every device.
 */
export function ChangeTableModal({
  order,
  onClose,
  onDone
}: {
  order: OrderWithItems
  onClose: () => void
  onDone: () => void
}) {
  const tablesQ = useLiveQuery(listTables)
  const [pick, setPick] = useState<number | null>(order.table_id)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const tables = tablesQ.data ?? []
  const selected = tables.find(t => t.id === pick) ?? null
  const changed = pick !== null && pick !== order.table_id

  async function move() {
    if (pick === null || !changed || busy) return
    setBusy(true)
    setError(null)
    try {
      await changeOrderTable(order.id, pick, order.version)
      onDone()
    } catch (e) {
      setError(
        isConflict(e)
          ? 'Someone else changed this order a moment ago. Close this window, reopen it, then try again.'
          : msg(e)
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Change table"
      subtitle={`Order ${orderNo(order.order_number)} · now ${tableTitle(order)}`}
      onClose={onClose}
    >
      <div className="space-y-4">
        <p className="text-sm font-semibold text-cafe-600">
          The order moves as it is — items, kitchen status and bill stay the same. The old table
          becomes free and the new table becomes active.
        </p>

        {tablesQ.loading && !tablesQ.data ? (
          <Spinner label="Loading tables…" />
        ) : (
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
            {tables.map(t => {
              const current = t.id === order.table_id
              const busyTable = t.status === 'occupied' && !current
              const isPicked = pick === t.id
              const short = /^table\s*[0-9]+$/i.test(t.label.trim())
                ? t.label.trim().replace(/^table\s*/i, '')
                : t.label
              return (
                <button
                  key={t.id}
                  type="button"
                  disabled={busyTable}
                  title={
                    current
                      ? `${t.label} — current table`
                      : busyTable
                        ? `${t.label} — already has an open order`
                        : t.label
                  }
                  onClick={() => {
                    setPick(t.id)
                    setError(null)
                  }}
                  className={`flex min-w-0 flex-col items-center justify-center rounded-xl border px-1 py-2 leading-none ${
                    isPicked
                      ? 'border-gold-500 bg-gold-400 text-[#0b0b0d]'
                      : busyTable
                        ? 'border-cafe-100 bg-cafe-50 text-cafe-300'
                        : 'border-cafe-200 bg-cafe-100 text-cafe-800'
                  }`}
                >
                  <span
                    className={`block max-w-full truncate text-[10px] font-bold uppercase ${
                      isPicked ? 'opacity-70' : 'opacity-60'
                    }`}
                  >
                    {current ? 'Now' : busyTable ? 'In use' : 'Free'}
                  </span>
                  <span className="mt-1 block max-w-full truncate text-base font-extrabold">
                    {short}
                  </span>
                </button>
              )
            })}
          </div>
        )}

        <p className="text-xs font-semibold text-cafe-500">
          Grey tables already have an open order. Pick a free one.
        </p>

        <ErrorNote>{error ?? tablesQ.error}</ErrorNote>

        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} className="btn-ghost">
            Keep {tableTitle(order)}
          </button>
          <button
            type="button"
            disabled={!changed || busy}
            onClick={() => void move()}
            className="btn-primary"
          >
            {busy ? 'Moving…' : selected ? `Move to ${selected.label}` : 'Move order'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
