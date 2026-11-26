import { useEffect } from 'react'
import type { Bill, OrderWithItems, Settings } from '../lib/types'
import { money, orderNo, printOnce, shortDateTime } from '../lib/utils'
import { Modal } from './UI'

function Line({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between gap-2 ${bold ? 'text-[1.2em] font-bold' : ''}`}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  )
}

/** A printable bill for an order that has not been paid yet. */
export function billFromOrder(order: OrderWithItems): Bill {
  return {
    id: order.id,
    bill_number: 0,
    order_id: order.id,
    order_number: order.order_number,
    order_type: order.order_type,
    table_label: order.table_label,
    subtotal: order.subtotal,
    parcel_charge: order.parcel_charge ?? 0,
    discount: order.discount,
    discount_kind: order.discount > 0 ? 'amount' : 'none',
    discount_percent: 0,
    tax_percent: order.tax_percent,
    tax_total: order.tax_total,
    total: order.total,
    payment_method: 'cash',
    items_snapshot: order.order_items.map(item => ({
      name: item.name,
      price: item.price,
      quantity: item.quantity,
      note: item.note,
      status: item.status,
      parcel: item.parcel
    })),
    created_at: order.created_at
  }
}

/**
 * "10%" for a percentage discount, otherwise the rupee amount. No discount
 * prints a small dash, never "₹0".
 */
function discountText(bill: Bill): string {
  if ((bill.discount ?? 0) <= 0) return '—'
  if (bill.discount_kind === 'percent' && (bill.discount_percent ?? 0) > 0) {
    return `${bill.discount_percent}%`
  }
  return money(bill.discount)
}

/**
 * Printed bill: logo and name, order number and date, items, then Subtotal,
 * Discount, Grand Total, how it was paid, and the footer. `unpaid` drops the
 * payment line while a receipt is printed before payment.
 */
/** Always 60 mm wide - the app has a single paper size for every print. */
export function Receipt({
  bill,
  settings,
  unpaid = false
}: {
  bill: Bill
  settings: Settings
  unpaid?: boolean
}) {
  const method = bill.payment_method === 'cash' ? 'CASH' : bill.payment_method === 'upi' ? 'UPI / GPAY' : 'OTHER'

  return (
    <div
      id="receipt-print"
      className="receipt mx-auto bg-white px-2 py-3 font-mono leading-snug text-black"
    >
      <div className="text-center">
        <img
          src="/icons/bill-logo.png"
          alt="JES Cafe emblem"
          className="mx-auto mb-1 block h-[24mm] w-auto max-w-full bg-white object-contain"
        />
        <p className="text-[1.35em] font-bold uppercase tracking-wide">{settings.cafe_name}</p>
        {settings.address ? <p>{settings.address}</p> : null}
        {settings.phone ? <p>Ph: {settings.phone}</p> : null}
      </div>

      <div className="my-1 border-t border-dashed border-black" />

      <Line label="Order" value={orderNo(bill.order_number)} />
      <Line label="Date" value={shortDateTime(bill.created_at)} />

      <div className="my-1 border-t border-dashed border-black" />

      <table className="w-full">
        <thead>
          <tr>
            <th align="left" className="font-bold">
              Item
            </th>
            <th align="center" className="font-bold">
              Qty
            </th>
            <th align="right" className="font-bold">
              Amt
            </th>
          </tr>
        </thead>
        <tbody>
          {bill.items_snapshot.map((item, i) => (
            <tr key={`${item.name}-${i}`}>
              <td>
                {item.name}
                {item.parcel ? <div className="pl-1 text-[0.85em]">(Parcel)</div> : null}
                {item.note ? <div className="pl-1 text-[0.85em]">({item.note})</div> : null}
              </td>
              <td align="center">{item.quantity}</td>
              <td align="right">{money(item.price * item.quantity)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="my-1 border-t border-dashed border-black" />

      <Line label="Subtotal" value={money(bill.subtotal)} />
      {bill.parcel_charge > 0 ? (
        <Line label="Parcel charge" value={money(bill.parcel_charge)} />
      ) : null}
      <Line label="Discount" value={discountText(bill)} />
      {bill.tax_total > 0 ? (
        <Line label={`Tax ${bill.tax_percent}%`} value={money(bill.tax_total)} />
      ) : null}
      <div className="my-0.5 border-t border-dashed border-black" />
      <Line label="GRAND TOTAL" value={money(bill.total)} bold />

      {!unpaid ? (
        <>
          <div className="my-1 border-t border-dashed border-black" />
          <Line label="Payment" value={method} />
        </>
      ) : null}

      <div className="my-1 border-t border-dashed border-black" />

      <p className="text-center font-bold">{settings.receipt_footer || 'Thank you, visit again!'}</p>
      <p className="mt-1 text-center text-[0.85em]">Bill generated by JES Cafe</p>
    </div>
  )
}

/** Shows a saved receipt with a print button (reprint from history). */
export function ReceiptModal({
  bill,
  settings,
  onClose
}: {
  bill: Bill
  settings: Settings
  onClose: () => void
}) {
  return (
    <Modal
      title={`Receipt ${orderNo(bill.order_number)}`}
      subtitle={`Order ${orderNo(bill.order_number)} · ${money(bill.total)}`}
      onClose={onClose}
    >
      <div className="space-y-3">
        <div className="no-print flex items-center gap-2">
          <span className="text-xs font-bold text-cafe-500">60 mm roll</span>
          <button type="button" onClick={printOnce} className="btn-primary btn-sm ml-auto">
            Print receipt
          </button>
        </div>
        <div className="overflow-x-auto rounded-xl border border-cafe-100 bg-white p-2">
          <Receipt bill={bill} settings={settings} />
        </div>
      </div>
    </Modal>
  )
}

/**
 * Print a bill for an unpaid order. The order stays active and unpaid — this
 * only opens the print dialog with the bill layout.
 */
export function OrderedPrintModal({
  order,
  settings,
  onClose
}: {
  order: OrderWithItems
  settings: Settings
  onClose: () => void
}) {
  const bill = billFromOrder(order)

  useEffect(() => {
    const timer = window.setTimeout(printOnce, 350)
    return () => window.clearTimeout(timer)
  }, [])

  return (
    <Modal
      title={`Print bill · ${orderNo(order.order_number)}`}
      subtitle="The order stays open until payment is saved."
      onClose={onClose}
    >
      <div className="space-y-3">
        <div className="no-print flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-cafe-500">60 mm roll</span>
          <button type="button" onClick={printOnce} className="btn-primary btn-sm ml-auto">
            Print again
          </button>
        </div>
        <div className="overflow-x-auto rounded-xl border border-cafe-100 bg-white p-2">
          <Receipt bill={bill} settings={settings} unpaid />
        </div>
      </div>
    </Modal>
  )
}
