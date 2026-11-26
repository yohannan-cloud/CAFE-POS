import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { getSettings, listBills, listExpenses, listOrders, listPayments } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { supabase } from '../../lib/supabase'
import { useLiveQuery } from '../../lib/live'
import { dayStart, todayResetTime, useNow } from '../../lib/day'
import type { Bill } from '../../lib/types'
import {
  dayKey,
  downloadCsv,
  money,
  monthKey,
  monthLabel,
  printPage,
  shortDateTime,
  startOfMonth
} from '../../lib/utils'
import { ErrorNote, Spinner } from '../../components/UI'
import { AdminMenu } from './AdminMenu'
import { AdminOps } from './AdminOps'
import { AdminSettings } from './AdminSettings'

type Tab =
  | 'today'
  | 'monthly'
  | 'payments'
  | 'history'
  | 'expenses'
  | 'menu'
  | 'tables'
  | 'settings'

const TABS: { id: Tab; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'monthly', label: 'Monthly sales' },
  { id: 'payments', label: 'Payments' },
  { id: 'history', label: 'Order history' },
  { id: 'expenses', label: 'Expenses & profit' },
  { id: 'menu', label: 'Menu' },
  { id: 'tables', label: 'Tables' },
  { id: 'settings', label: 'Settings' }
]

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className={`card p-3 ${tone ?? ''}`}>
      <p className="text-[11px] font-bold uppercase tracking-wide text-cafe-500">{label}</p>
      <p className="mt-1 text-xl font-extrabold text-cafe-900">{value}</p>
    </div>
  )
}

function sumBills(bills: Bill[]): number {
  return bills.reduce((sum, b) => sum + b.total, 0)
}

function DailyReport() {
  const settingsQ = useLiveQuery(getSettings)
  const now = useNow()
  const dayBegin = dayStart(settingsQ.data, now)
  const dayBeginISO = dayBegin.toISOString()
  const resetAt = todayResetTime(settingsQ.data, now)
  const ordersQ = useLiveQuery(listOrders)
  const billsQ = useLiveQuery(() => listBills(dayBeginISO), [dayBeginISO])
  const expensesQ = useLiveQuery(() => listExpenses(dayKey(), dayKey()))

  const bills = billsQ.data ?? []
  const orders = ordersQ.data ?? []
  const expenses = expensesQ.data ?? []

  const sales = sumBills(bills)
  const cash = bills.filter(b => b.payment_method === 'cash').reduce((s, b) => s + b.total, 0)
  const upi = bills.filter(b => b.payment_method === 'upi').reduce((s, b) => s + b.total, 0)
  const discounts = bills.reduce((s, b) => s + b.discount, 0)
  const spend = expenses.reduce((s, e) => s + e.amount, 0)
  // a manual “Reset day” moves the start, so old cancelled orders drop out too
  const cancelled = orders.filter(
    o => o.status === 'cancelled' && new Date(o.created_at).getTime() >= dayBegin.getTime()
  )

  function exportDaily() {
    const rows: (string | number)[][] = [
      ['Daily sales report', dayKey()],
      [],
      ['Bill no', 'Order no', 'Table/Type', 'Time', 'Method', 'Subtotal', 'Discount', 'Tax', 'Total'],
      ...bills.map(b => [
        b.bill_number,
        b.order_number,
        b.order_type === 'takeaway' ? 'Takeaway' : b.table_label ?? '',
        shortDateTime(b.created_at),
        b.payment_method,
        b.subtotal,
        b.discount,
        b.tax_total,
        b.total
      ]),
      [],
      ['Bills', bills.length],
      ['Total sales', sales],
      ['Cash', cash],
      ['UPI', upi],
      ['Discounts', discounts],
      ['Expenses', spend],
      ['Net profit', sales - spend],
      ['Cancelled orders', cancelled.length]
    ]
    downloadCsv(`daily-sales-${dayKey()}.csv`, rows)
  }

  if (billsQ.loading && !billsQ.data) return <Spinner label="Loading today’s sales…" />

  return (
    <div className="space-y-3">
      <div className="no-print flex flex-wrap gap-2">
        <button type="button" onClick={exportDaily} className="btn-ghost btn-sm">
          Export CSV (Excel)
        </button>
        <button type="button" onClick={printPage} className="btn-ghost btn-sm">
          Print / Save PDF
        </button>
      </div>

      <ErrorNote>{billsQ.error ?? ordersQ.error ?? expensesQ.error ?? settingsQ.error}</ErrorNote>

      {resetAt ? (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
          This day was reset at {shortDateTime(resetAt.toISOString())} — only bills after that moment
          are counted below.
        </p>
      ) : null}

      <div className="print-area space-y-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Sales today" value={money(sales)} />
          <Stat label="Bills" value={String(bills.length)} />
          <Stat label="Cash" value={money(cash)} />
          <Stat label="UPI / GPay" value={money(upi)} />
          <Stat label="Discounts" value={money(discounts)} />
          <Stat label="Expenses today" value={money(spend)} />
          <Stat label="Net profit" value={money(sales - spend)} />
        </div>

        <div className="card overflow-x-auto">
          <div className="border-b border-cafe-100 px-3 py-2 text-sm font-extrabold">
            Today’s bills
          </div>
          {bills.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-cafe-400">No bills yet today.</p>
          ) : (
            <table className="w-full min-w-[480px] text-left text-sm">
              <thead className="bg-cafe-50 text-[11px] uppercase text-cafe-500">
                <tr>
                  <th className="px-3 py-2">Bill</th>
                  <th className="px-3 py-2">Table</th>
                  <th className="px-3 py-2">Time</th>
                  <th className="px-3 py-2">Paid by</th>
                  <th className="px-3 py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {bills.map(b => (
                  <tr key={b.id} className="border-t border-cafe-100">
                    <td className="px-3 py-2 font-semibold">#{b.bill_number}</td>
                    <td className="px-3 py-2">
                      {b.order_type === 'takeaway' ? 'Takeaway' : b.table_label}
                    </td>
                    <td className="px-3 py-2 text-cafe-500">{shortDateTime(b.created_at)}</td>
                    <td className="px-3 py-2 uppercase">{b.payment_method}</td>
                    <td className="px-3 py-2 text-right font-bold">{money(b.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {cancelled.length > 0 ? (
          <div className="card p-3">
            <p className="text-sm font-extrabold">Cancelled orders today ({cancelled.length})</p>
            <ul className="mt-1 space-y-1 text-sm">
              {cancelled.map(o => (
                <li key={o.id} className="flex justify-between gap-2">
                  <span>
                    #{o.order_number} · {o.cancel_reason ?? 'no reason'}
                  </span>
                  <span className="font-semibold">{money(o.total)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  )
}

function MonthlyReport() {
  const buckets = (() => {
    const out: { key: string; start: Date; end: Date }[] = []
    const now = new Date()
    for (let i = 5; i >= 0; i--) {
      out.push({
        key: monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)),
        start: new Date(now.getFullYear(), now.getMonth() - i, 1),
        end: new Date(now.getFullYear(), now.getMonth() - i + 1, 1)
      })
    }
    return out
  })()

  const billsQ = useLiveQuery(() => listBills(buckets[0].start.toISOString()))
  const expensesQ = useLiveQuery(() => listExpenses(dayKey(buckets[0].start)))

  const bills = billsQ.data ?? []
  const expenses = expensesQ.data ?? []

  const rows = buckets.map(b => {
    const monthBills = bills.filter(x => {
      const d = new Date(x.created_at)
      return d >= b.start && d < b.end
    })
    const monthExpenses = expenses.filter(e => {
      const d = new Date(`${e.spent_on}T00:00:00`)
      return d >= b.start && d < b.end
    })
    const revenue = sumBills(monthBills)
    const expenseTotal = monthExpenses.reduce((s, e) => s + e.amount, 0)
    return {
      key: b.key,
      bills: monthBills,
      revenue,
      cash: monthBills.filter(x => x.payment_method === 'cash').reduce((s, x) => s + x.total, 0),
      upi: monthBills.filter(x => x.payment_method === 'upi').reduce((s, x) => s + x.total, 0),
      expenses: expenseTotal,
      profit: revenue - expenseTotal
    }
  })

  const current = rows[rows.length - 1]
  const previous = rows[rows.length - 2]
  const growth =
    previous && previous.revenue > 0
      ? Math.round(((current.revenue - previous.revenue) / previous.revenue) * 100)
      : null

  function exportMonthly() {
    downloadCsv(`monthly-sales-${current.key}.csv`, [
      ['Month', 'Bills', 'Revenue', 'Cash', 'UPI', 'Expenses', 'Profit'],
      ...rows.map(r => [
        monthLabel(r.key),
        r.bills.length,
        r.revenue,
        r.cash,
        r.upi,
        r.expenses,
        r.profit
      ])
    ])
  }

  if (billsQ.loading && !billsQ.data) return <Spinner label="Building monthly report…" />

  return (
    <div className="space-y-3">
      <div className="no-print flex flex-wrap gap-2">
        <button type="button" onClick={exportMonthly} className="btn-ghost btn-sm">
          Export CSV (Excel)
        </button>
        <button type="button" onClick={printPage} className="btn-ghost btn-sm">
          Print / Save PDF
        </button>
      </div>
      <ErrorNote>{billsQ.error ?? expensesQ.error}</ErrorNote>

      <div className="print-area space-y-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Stat label={`This month (${monthLabel(current.key)})`} value={money(current.revenue)} />
          <Stat label="Bills this month" value={String(current.bills.length)} />
          <Stat
            label="vs last month"
            value={growth === null ? '—' : `${growth > 0 ? '+' : ''}${growth}%`}
          />
        </div>

        <div className="card overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-cafe-50 text-[11px] uppercase text-cafe-500">
              <tr>
                <th className="px-3 py-2">Month</th>
                <th className="px-3 py-2 text-right">Bills</th>
                <th className="px-3 py-2 text-right">Revenue</th>
                <th className="px-3 py-2 text-right">Cash</th>
                <th className="px-3 py-2 text-right">UPI</th>
                <th className="px-3 py-2 text-right">Expenses</th>
                <th className="px-3 py-2 text-right">Profit</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.key} className="border-t border-cafe-100">
                  <td className="px-3 py-2 font-semibold">{monthLabel(r.key)}</td>
                  <td className="px-3 py-2 text-right">{r.bills.length}</td>
                  <td className="px-3 py-2 text-right font-bold">{money(r.revenue)}</td>
                  <td className="px-3 py-2 text-right">{money(r.cash)}</td>
                  <td className="px-3 py-2 text-right">{money(r.upi)}</td>
                  <td className="px-3 py-2 text-right">{money(r.expenses)}</td>
                  <td className="px-3 py-2 text-right font-bold">{money(r.profit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function PaymentsReport() {
  const from = startOfMonth()
  const paymentsQ = useLiveQuery(() => listPayments(from.toISOString()))
  const payments = paymentsQ.data ?? []
  const cash = payments.filter(p => p.method === 'cash').reduce((s, p) => s + p.amount, 0)
  const upi = payments.filter(p => p.method === 'upi').reduce((s, p) => s + p.amount, 0)
  const other = payments.filter(p => p.method === 'other').reduce((s, p) => s + p.amount, 0)
  const total = cash + upi + other

  function exportPayments() {
    downloadCsv(`payments-${monthKey(new Date())}.csv`, [
      ['Date', 'Method', 'Amount', 'Tendered', 'Change', 'Reference'],
      ...payments.map(p => [
        shortDateTime(p.created_at),
        p.method,
        p.amount,
        p.tendered ?? '',
        p.change_due ?? '',
        p.txn_ref ?? ''
      ])
    ])
  }

  if (paymentsQ.loading && !paymentsQ.data) return <Spinner label="Loading payments…" />

  return (
    <div className="space-y-3">
      <div className="no-print flex flex-wrap gap-2">
        <button type="button" onClick={exportPayments} className="btn-ghost btn-sm">
          Export CSV (Excel)
        </button>
        <button type="button" onClick={printPage} className="btn-ghost btn-sm">
          Print / Save PDF
        </button>
      </div>
      <ErrorNote>{paymentsQ.error}</ErrorNote>

      <div className="print-area space-y-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Collected this month" value={money(total)} />
          <Stat label="Cash" value={money(cash)} />
          <Stat label="UPI / GPay" value={money(upi)} />
          <Stat label="Other" value={money(other)} />
        </div>

        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-cafe-50 text-[11px] uppercase text-cafe-500">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Method</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2">Reference</th>
              </tr>
            </thead>
            <tbody>
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-cafe-400">
                    No payments this month yet.
                  </td>
                </tr>
              ) : (
                payments.map(p => (
                  <tr key={p.id} className="border-t border-cafe-100">
                    <td className="px-3 py-2">{shortDateTime(p.created_at)}</td>
                    <td className="px-3 py-2 uppercase">{p.method}</td>
                    <td className="px-3 py-2 text-right font-bold">{money(p.amount)}</td>
                    <td className="px-3 py-2 text-cafe-500">{p.txn_ref ?? '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// Older versions kept a 30-minute pass in sessionStorage. It is no longer read
// anywhere; it is only removed so an old pass cannot linger on the phone.
const LEGACY_UNLOCK_KEY = 'jes-admin-unlocked-at'

/** Password-only gate: the same password used to sign in, no user name. */
function AdminLock({ onUnlocked, onBack }: { onUnlocked: () => void; onBack: () => void }) {
  const { session } = useAuth()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function unlock(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const email = session?.user.email
    if (!email) {
      setError('Sign out and sign in again, then try.')
      return
    }
    setBusy(true)
    try {
      const { error: authError } = await supabase.auth.signInWithPassword({ email, password })
      if (authError) setError('That password is not correct. Please try again.')
      else onUnlocked()
    } catch {
      setError('Could not check the password. Check your internet and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-cafe-50 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-4">
          <button type="button" onClick={onBack} className="btn-ghost btn-sm">
            ← Dashboard
          </button>
        </div>
        <form onSubmit={unlock} className="card space-y-4 p-5">
          <div>
            <h1 className="text-xl font-extrabold text-cafe-900">Admin panel</h1>
            <p className="mt-1 text-sm font-semibold text-cafe-500">
              Enter your password to open the admin panel.
            </p>
          </div>
          <label className="block">
            <span className="label">Password</span>
            <input
              type="password"
              className="input"
              value={password}
              onChange={e => setPassword(e.target.value)}
              autoFocus
              autoComplete="current-password"
              placeholder="••••••••"
            />
          </label>
          <ErrorNote>{error}</ErrorNote>
          <button type="submit" disabled={busy || password.length === 0} className="btn-primary w-full">
            {busy ? 'Checking…' : 'Unlock admin'}
          </button>
        </form>
        <p className="mt-3 text-center text-xs font-semibold text-cafe-500">
          This is the same password you use to sign in. You will be asked for it every time you open
          the panel.
        </p>
      </div>
    </div>
  )
}

export function AdminPanel() {
  const [tab, setTab] = useState<Tab>('today')
  const navigate = useNavigate()
  // The unlock lives only in this screen's memory. Leaving the panel (or
  // reloading the page) throws it away, so the password is asked on every
  // single entry - no 30-minute pass any more.
  const [unlocked, setUnlocked] = useState(false)

  function leave() {
    setUnlocked(false)
    sessionStorage.removeItem(LEGACY_UNLOCK_KEY)
    navigate('/owner')
  }

  if (!unlocked) {
    return <AdminLock onBack={leave} onUnlocked={() => setUnlocked(true)} />
  }

  return (
    <div className="min-h-screen bg-cafe-50 pb-10">
      <header className="sticky top-0 z-30 border-b border-cafe-100 bg-cafe-100">
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-2.5">
          <button type="button" onClick={leave} className="btn-ghost btn-sm">
            ← Dashboard
          </button>
          <h1 className="min-w-0 flex-1 truncate text-base font-extrabold">Admin panel</h1>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-3 pb-2">
          {TABS.map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-bold ${
                tab === t.id ? 'bg-gold-500 text-[#0b0b0d]' : 'bg-cafe-50 text-cafe-600'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-4">
        {tab === 'today' ? <DailyReport /> : null}
        {tab === 'monthly' ? <MonthlyReport /> : null}
        {tab === 'payments' ? <PaymentsReport /> : null}
        {tab === 'history' ? <AdminOps initial="history" /> : null}
        {tab === 'expenses' ? <AdminOps initial="expenses" /> : null}
        {tab === 'menu' ? <AdminMenu /> : null}
        {tab === 'tables' || tab === 'settings' ? (
          <AdminSettings initial={tab === 'tables' ? 'tables' : 'settings'} />
        ) : null}
      </main>
    </div>
  )
}
