import { useMemo, useState } from 'react'
import { addExpense, deleteExpense, listBills, listExpenses, listOrders } from '../../lib/api'
import { useLiveQuery } from '../../lib/live'
import type { Expense } from '../../lib/types'
import {
  dayKey,
  downloadCsv,
  money,
  msg,
  shortDateTime,
  startOfMonth
} from '../../lib/utils'
import { ErrorNote, Spinner } from '../../components/UI'

const CATEGORIES: Expense['category'][] = ['ingredients', 'electricity', 'rent', 'salary', 'other']

export function AdminOps({ initial }: { initial: 'history' | 'expenses' }) {
  const [section, setSection] = useState(initial)
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setSection('history')}
          className={`rounded-full px-3 py-1.5 text-xs font-bold ${
            section === 'history' ? 'bg-gold-500 text-[#0b0b0d]' : 'bg-cafe-100 text-cafe-600'
          }`}
        >
          Order history
        </button>
        <button
          type="button"
          onClick={() => setSection('expenses')}
          className={`rounded-full px-3 py-1.5 text-xs font-bold ${
            section === 'expenses' ? 'bg-gold-500 text-[#0b0b0d]' : 'bg-cafe-100 text-cafe-600'
          }`}
        >
          Expenses & profit
        </button>
      </div>
      {section === 'history' ? <OrderHistory /> : <Expenses />}
    </div>
  )
}

function OrderHistory() {
  const ordersQ = useLiveQuery(listOrders)
  const billsQ = useLiveQuery(() => listBills(startOfMonth().toISOString()))
  const [filter, setFilter] = useState<'all' | 'completed' | 'cancelled' | 'edited'>('all')

  const orders = ordersQ.data ?? []
  const bills = billsQ.data ?? []

  const filtered = useMemo(() => {
    if (filter === 'completed') return orders.filter(o => o.status === 'completed')
    if (filter === 'cancelled') return orders.filter(o => o.status === 'cancelled')
    if (filter === 'edited') return orders.filter(o => o.version > 1)
    return orders
  }, [orders, filter])

  function exportOrders() {
    const rows: (string | number | null)[][] = [
      ['Order no', 'Type', 'Table', 'Status', 'Created', 'Version', 'Total', 'Cancel reason', 'Items'],
      ...filtered.map(o => [
        o.order_number,
        o.order_type,
        o.table_label ?? '',
        o.status,
        shortDateTime(o.created_at),
        o.version,
        o.total,
        o.cancel_reason ?? '',
        o.order_items.map(i => `${i.quantity}x ${i.name}${i.note ? ` (${i.note})` : ''}`).join('; ')
      ])
    ]
    downloadCsv(`order-history-${dayKey()}.csv`, rows)
  }

  if (ordersQ.loading && !ordersQ.data) return <Spinner label="Loading order history…" />

  return (
    <div className="space-y-3">
      <div className="no-print flex flex-wrap items-center gap-2">
        {(
          [
            ['all', 'All orders'],
            ['completed', 'Paid'],
            ['cancelled', 'Cancelled'],
            ['edited', 'Edited']
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setFilter(value)}
            className={`rounded-full px-3 py-1.5 text-xs font-bold ${
              filter === value ? 'bg-gold-500 text-[#0b0b0d]' : 'bg-cafe-100 text-cafe-600'
            }`}
          >
            {label}
          </button>
        ))}
        <button type="button" onClick={exportOrders} className="btn-ghost btn-sm ml-auto">
          Export CSV (Excel)
        </button>
      </div>

      <ErrorNote>{ordersQ.error ?? billsQ.error}</ErrorNote>

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="bg-cafe-50 text-[11px] uppercase text-cafe-500">
            <tr>
              <th className="px-3 py-2">Order</th>
              <th className="px-3 py-2">Table</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Created</th>
              <th className="px-3 py-2">Items</th>
              <th className="px-3 py-2 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-cafe-400">
                  No orders match this filter.
                </td>
              </tr>
            ) : (
              filtered.map(o => (
                <tr key={o.id} className="border-t border-cafe-100">
                  <td className="px-3 py-2 font-semibold">
                    #{o.order_number}
                    {o.version > 1 ? (
                      <span className="ml-1 pill bg-amber-100 text-amber-800">edited</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    {o.order_type === 'takeaway' ? 'Takeaway' : o.table_label}
                  </td>
                  <td className="px-3 py-2">
                    <span className="pill bg-cafe-100 text-cafe-700">{o.status}</span>
                    {o.cancel_reason ? (
                      <span className="block text-[11px] text-red-600">{o.cancel_reason}</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-cafe-500">{shortDateTime(o.created_at)}</td>
                  <td className="max-w-[260px] px-3 py-2 text-xs text-cafe-600">
                    {o.order_items.map(i => `${i.quantity}× ${i.name}`).join(', ')}
                  </td>
                  <td className="px-3 py-2 text-right font-bold">{money(o.total)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="card p-3">
        <p className="text-xs font-bold uppercase tracking-wide text-cafe-500">
          Bills this month
        </p>
        <p className="text-lg font-extrabold">
          {bills.length} bills · {money(bills.reduce((s, b) => s + b.total, 0))}
        </p>
      </div>
    </div>
  )
}

function Expenses() {
  const monthStart = dayKey(startOfMonth())
  const expensesQ = useLiveQuery(() => listExpenses(monthStart, dayKey()))
  const billsQ = useLiveQuery(() => listBills(startOfMonth().toISOString()))

  const [category, setCategory] = useState<Expense['category']>('ingredients')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [spentOn, setSpentOn] = useState(dayKey())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const expenses = expensesQ.data ?? []
  const bills = billsQ.data ?? []
  const revenue = bills.reduce((s, b) => s + b.total, 0)
  const spend = expenses.reduce((s, e) => s + e.amount, 0)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const value = Number(amount)
    if (!value || value <= 0) {
      setError('Enter an expense amount greater than zero.')
      return
    }
    setBusy(true)
    try {
      await addExpense({ category, amount: value, note: note.trim(), spent_on: spentOn })
      setAmount('')
      setNote('')
      expensesQ.reload()
    } catch (err) {
      setError(msg(err))
    } finally {
      setBusy(false)
    }
  }

  function exportExpenses() {
    downloadCsv(`expenses-${dayKey()}.csv`, [
      ['Date', 'Category', 'Amount', 'Note'],
      ...expenses.map(e => [e.spent_on, e.category, e.amount, e.note ?? '']),
      [],
      ['Revenue this month', revenue],
      ['Expenses this month', spend],
      ['Profit this month', revenue - spend]
    ])
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="card p-3">
          <p className="text-[11px] font-bold uppercase text-cafe-500">Revenue (month)</p>
          <p className="text-xl font-extrabold">{money(revenue)}</p>
        </div>
        <div className="card p-3">
          <p className="text-[11px] font-bold uppercase text-cafe-500">Expenses (month)</p>
          <p className="text-xl font-extrabold">{money(spend)}</p>
        </div>
        <div className="card p-3">
          <p className="text-[11px] font-bold uppercase text-cafe-500">Profit (month)</p>
          <p className="text-xl font-extrabold">{money(revenue - spend)}</p>
        </div>
      </div>

      <form onSubmit={submit} className="card space-y-2 p-3">
        <div className="grid gap-2 sm:grid-cols-4">
          <label className="block">
            <span className="label">Category</span>
            <select
              className="input"
              value={category}
              onChange={e => setCategory(e.target.value as Expense['category'])}
            >
              {CATEGORIES.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Amount (₹)</span>
            <input
              className="input"
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={e => setAmount(e.target.value)}
              placeholder="0"
            />
          </label>
          <label className="block">
            <span className="label">Date</span>
            <input
              className="input"
              type="date"
              value={spentOn}
              onChange={e => setSpentOn(e.target.value)}
            />
          </label>
          <label className="block">
            <span className="label">Note</span>
            <input
              className="input"
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder="optional"
            />
          </label>
        </div>
        <ErrorNote>{error}</ErrorNote>
        <button type="submit" disabled={busy} className="btn-primary btn-sm">
          {busy ? 'Saving…' : 'Add expense'}
        </button>
      </form>

      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-sm font-extrabold uppercase tracking-wide text-cafe-600">
          This month’s expenses
        </h2>
        <button type="button" onClick={exportExpenses} className="btn-ghost btn-sm">
          Export CSV
        </button>
      </div>

      <div className="card overflow-hidden">
        {expenses.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-cafe-400">No expenses recorded yet.</p>
        ) : (
          <ul className="divide-y divide-cafe-100">
            {expenses.map(e => (
              <li key={e.id} className="flex items-center gap-2 px-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-bold capitalize">{e.category}</p>
                  <p className="text-xs text-cafe-500">
                    {e.spent_on}
                    {e.note ? ` · ${e.note}` : ''}
                  </p>
                </div>
                <span className="font-bold">{money(e.amount)}</span>
                <button
                  type="button"
                  onClick={() => {
                    if (!window.confirm('Delete this expense?')) return
                    void deleteExpense(e.id).then(() => expensesQ.reload())
                  }}
                  className="text-xs font-bold uppercase text-red-600"
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
