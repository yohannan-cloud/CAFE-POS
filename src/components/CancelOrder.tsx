import { useState } from 'react'
import { cancelOrder } from '../lib/api'
import type { OrderWithItems } from '../lib/types'
import { msg, orderNo } from '../lib/utils'
import { ErrorNote, Modal } from './UI'

/**
 * One simple confirmation for cancelling an order from any screen. Causes the
 * cancelled order to disappear from kitchen, service and order views on every
 * device through the live database channel.
 */
export function CancelOrderModal({
  order,
  onClose,
  onDone
}: {
  order: OrderWithItems
  onClose: () => void
  onDone: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function confirm() {
    setBusy(true)
    setError(null)
    try {
      await cancelOrder(order.id, 'Cancelled')
      onDone()
    } catch (e) {
      setError(msg(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={`Cancel order ${orderNo(order.order_number)}`}
      subtitle={order.order_type === 'takeaway' ? 'Takeaway' : order.table_label ?? 'Table'}
      onClose={onClose}
    >
      <div className="space-y-4">
        <p className="text-base font-extrabold text-cafe-900">Are you sure you want to cancel?</p>
        <p className="text-sm text-cafe-600">
          This order will be removed from the kitchen, service and order screens on every device.
        </p>
        <ErrorNote>{error}</ErrorNote>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} className="btn-ghost">
            No, keep it
          </button>
          <button type="button" onClick={() => void confirm()} disabled={busy} className="btn-danger">
            {busy ? 'Cancelling…' : 'Yes, cancel'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
