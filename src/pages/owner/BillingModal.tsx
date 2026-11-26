import { useState } from 'react'
import { createBill } from '../../lib/api'
import type { Bill, OrderWithItems, PaymentMethod, Settings } from '../../lib/types'
import { money, msg, orderNo, printOnce, round2 } from '../../lib/utils'
import { ErrorNote, Modal, ParcelBadge } from '../../components/UI'
import { Receipt } from '../../components/Receipt'

type DiscountMode = 'amount' | 'percent'

/**
 * Bill a table. Kept deliberately short so the whole modal — including the
 * "Save payment" button — fits on one phone screen with no scrolling.
 */
export function BillingModal({
  order,
  settings,
  onClose,
  onPaid
}: {
  order: OrderWithItems
  settings: Settings
  onClose: () => void
  onPaid: () => void
}) {
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [tendered, setTendered] = useState('')
  const [discountMode, setDiscountMode] = useState<DiscountMode>('amount')
  const [discountInput, setDiscountInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [bill, setBill] = useState<Bill | null>(null)

  const taxPct = Math.max(settings.tax_percent || 0, 0)
  const discountTyped = Math.max(Number(discountInput) || 0, 0)
  const discountPercent = discountMode === 'percent' ? Math.min(discountTyped, 100) : 0
  // The parcel money is part of what the customer pays (0023).
  const parcelCharge = round2(order.parcel_charge ?? 0)
  const base = round2(order.subtotal + parcelCharge)
  const discount = round2(
    discountMode === 'percent'
      ? base * discountPercent / 100
      : Math.min(discountTyped, base)
  )
  const subtotalAfterDiscount = round2(base - discount)
  const tax = round2(subtotalAfterDiscount * taxPct / 100)
  const total = round2(subtotalAfterDiscount + tax)
  const tenderedNum = Number(tendered) || 0
  const change = round2(tenderedNum - total)

  async function submit() {
    setError(null)
    if (method === 'cash' && tenderedNum < total) {
      setError('Cash received is less than the bill total.')
      return
    }
    setBusy(true)
    try {
      const saved = await createBill({
        orderId: order.id,
        method,
        discount,
        discountPercent: discountMode === 'percent' && discount > 0 ? discountPercent : null,
        discountKind: discount > 0 ? discountMode : 'none',
        taxPercent: taxPct,
        tendered: method === 'cash' ? tenderedNum : total,
        txnRef: ''
      })
      setBill(saved)
      onPaid()
    } catch (e) {
      setError(msg(e))
    } finally {
      setBusy(false)
    }
  }

  if (bill) {
    return (
      <Modal title="Payment complete" subtitle={money(bill.total)} onClose={onClose}>
        <div className="space-y-3">
          <div className="no-print flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-cafe-500">60 mm roll</span>
            <button type="button" onClick={printOnce} className="btn-primary btn-sm">
              Print receipt
            </button>
            <button type="button" onClick={onClose} className="btn-ghost btn-sm ml-auto">
              Done
            </button>
          </div>

          <div className="w-full max-w-full overflow-x-auto rounded-xl border border-cafe-100 bg-cafe-100 p-2">
            <Receipt bill={bill} settings={settings} />
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <Modal
      title={`Bill ${orderNo(order.order_number)}`}
      subtitle={`${order.order_type === 'takeaway' ? 'Takeaway' : order.table_label ?? 'Table'} · ${order.order_items.length} items`}
      onClose={onClose}
    >
      <div className="space-y-2.5">
        <div className="max-h-[24vh] overflow-y-auto rounded-lg bg-cafe-50 p-2.5 text-[13px] leading-snug">
          {order.order_items.map(item => (
            <div key={item.id} className="flex justify-between gap-2 py-0.5">
              <span className="flex min-w-0 flex-wrap items-center gap-1">
                <span>
                  {item.quantity}× {item.name}
                  {item.note ? <em className="text-amber-700"> ({item.note})</em> : null}
                </span>
                {item.parcel ? <ParcelBadge /> : null}
              </span>
              <span className="shrink-0 font-semibold">{money(item.price * item.quantity)}</span>
            </div>
          ))}
        </div>

        <div className="space-y-1.5 rounded-lg border border-cafe-100 px-3 py-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wide text-cafe-500">
              Discount
            </span>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setDiscountMode('amount')}
                aria-pressed={discountMode === 'amount'}
                className={`rounded-lg px-3 py-1 text-xs font-bold ${
                  discountMode === 'amount'
                    ? 'bg-gold-400 text-[#0b0b0d]'
                    : 'border border-cafe-200 bg-cafe-100 text-cafe-700'
                }`}
              >
                ₹ Amount
              </button>
              <button
                type="button"
                onClick={() => setDiscountMode('percent')}
                aria-pressed={discountMode === 'percent'}
                className={`rounded-lg px-3 py-1 text-xs font-bold ${
                  discountMode === 'percent'
                    ? 'bg-gold-400 text-[#0b0b0d]'
                    : 'border border-cafe-200 bg-cafe-100 text-cafe-700'
                }`}
              >
                % Percent
              </button>
            </div>
          </div>
          <input
            className="input py-2 text-base font-bold"
            type="number"
            inputMode="decimal"
            min="0"
            max={discountMode === 'percent' ? 100 : base}
            step={discountMode === 'percent' ? 1 : 1}
            value={discountInput}
            onChange={e => setDiscountInput(e.target.value)}
            placeholder={discountMode === 'percent' ? '0 %' : '0 ₹'}
            aria-label={discountMode === 'percent' ? 'Discount percentage' : 'Discount amount in rupees'}
          />
        </div>

        <div className="space-y-0.5 rounded-lg border border-cafe-100 px-3 py-2 text-[13px]">
          <div className="flex justify-between gap-2">
            <span>Subtotal</span>
            <span>{money(order.subtotal)}</span>
          </div>
          {parcelCharge > 0 ? (
            <div className="flex justify-between gap-2">
              <span>Parcel charge</span>
              <span>{money(parcelCharge)}</span>
            </div>
          ) : null}
          <div className="flex justify-between gap-2">
            <span>
              Discount
              {discountMode === 'percent' && discount > 0 ? ` (${discountPercent}%)` : ''}
            </span>
            <span>{discount > 0 ? `− ${money(discount)}` : '—'}</span>
          </div>
          {taxPct > 0 ? (
            <div className="flex justify-between gap-2">
              <span>Tax ({taxPct}%)</span>
              <span>{money(tax)}</span>
            </div>
          ) : null}
          <div className="flex items-baseline justify-between gap-2 border-t border-dashed border-cafe-200 pt-1">
            <span className="text-sm font-bold uppercase tracking-wide text-cafe-500">
              Grand Total
            </span>
            <span className="text-2xl font-extrabold">{money(total)}</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setMethod('cash')}
            className={`btn-sm rounded-xl py-2.5 text-sm font-bold ${
              method === 'cash'
                ? 'bg-gold-400 text-[#0b0b0d]'
                : 'border border-cafe-200 bg-cafe-100 text-cafe-700'
            }`}
          >
            Cash
          </button>
          <button
            type="button"
            onClick={() => setMethod('upi')}
            className={`btn-sm rounded-xl py-2.5 text-sm font-bold ${
              method === 'upi'
                ? 'bg-gold-400 text-[#0b0b0d]'
                : 'border border-cafe-200 bg-cafe-100 text-cafe-700'
            }`}
          >
            UPI / GPay
          </button>
        </div>

        {method === 'cash' ? (
          <div className="space-y-2">
            <label className="block">
              <span className="label">Cash received from customer</span>
              <input
                className="input py-2 text-base font-bold"
                type="number"
                inputMode="decimal"
                min="0"
                value={tendered}
                onChange={e => setTendered(e.target.value)}
                placeholder={String(total)}
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTendered(String(total))}
                className="btn-ghost btn-sm"
              >
                Exact
              </button>
              <button type="button" onClick={() => setTendered('500')} className="btn-ghost btn-sm">
                ₹500
              </button>
            </div>
            <p
              className={`rounded-lg px-3 py-1.5 text-sm font-bold ${
                tenderedNum >= total
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'bg-amber-50 text-amber-800'
              }`}
            >
              Balance to return: {tenderedNum >= total ? money(change) : '—'}
            </p>
          </div>
        ) : (
          <p className="rounded-lg bg-cafe-50 px-3 py-2 text-[13px] font-semibold text-cafe-600">
            Collect the payment by UPI / GPay, then save. No reference number needed.
          </p>
        )}

        <ErrorNote>{error}</ErrorNote>

        <button
          type="button"
          disabled={busy}
          onClick={() => void submit()}
          className="btn-green w-full py-3 text-base"
        >
          {busy ? 'Saving payment…' : `Save payment · ${money(total)}`}
        </button>
      </div>
    </Modal>
  )
}
