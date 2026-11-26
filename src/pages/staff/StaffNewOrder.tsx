import { useState } from 'react'
import { OrderComposer } from '../../components/OrderComposer'

export function StaffNewOrder() {
  const [composerKey, setComposerKey] = useState(0)
  const [flash, setFlash] = useState<string | null>(null)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
          <h1 className="text-xl font-extrabold text-cafe-900">New order</h1>
        </div>
        {flash ? (
          <span className="pill bg-emerald-100 text-emerald-800">{flash}</span>
        ) : null}
      </div>

      <OrderComposer
        key={composerKey}
        wizard
        onSaved={() => {
          setComposerKey(k => k + 1)
          setFlash('Order sent to kitchen')
          window.setTimeout(() => setFlash(null), 5000)
        }}
      />
    </div>
  )
}
