import type { ReactNode } from 'react'
import type { OrderStatus } from '../lib/types'

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-10 text-sm font-semibold text-cafe-500">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-cafe-300 border-t-cafe-700" />
      {label ?? 'Loading…'}
    </div>
  )
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
      {children}
    </div>
  )
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="card flex flex-col items-center gap-1 px-4 py-10 text-center">
      <p className="font-bold text-cafe-700">{title}</p>
      {hint ? <p className="text-sm text-cafe-500">{hint}</p> : null}
    </div>
  )
}

const STATUS_STYLES: Record<OrderStatus, string> = {
  new: 'bg-amber-100 text-amber-800',
  confirmed: 'bg-blue-100 text-blue-800',
  ready: 'bg-emerald-100 text-emerald-800',
  completed: 'bg-cafe-100 text-cafe-700',
  cancelled: 'bg-red-100 text-red-700'
}

const STATUS_LABELS: Record<OrderStatus, string> = {
  new: 'New',
  confirmed: 'Confirmed',
  ready: 'Ready — waiting for service',
  completed: 'Paid',
  cancelled: 'Cancelled'
}

export function StatusPill({ status }: { status: OrderStatus }) {
  return <span className={`pill ${STATUS_STYLES[status]}`}>{STATUS_LABELS[status]}</span>
}

export function Modal({
  title,
  subtitle,
  children,
  onClose,
  wide
}: {
  title: string
  subtitle?: string
  children: ReactNode
  onClose: () => void
  wide?: boolean
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4">
      <div
        className={`flex max-h-[92vh] w-full max-w-full flex-col overflow-hidden rounded-t-3xl bg-cafe-50 shadow-xl supports-[height:100dvh]:max-h-[92dvh] sm:rounded-2xl ${
          wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'
        }`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-cafe-100 bg-cafe-100 px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-cafe-900">{title}</h2>
            {subtitle ? <p className="text-xs font-semibold text-cafe-500">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-lg px-2 py-1 text-xl leading-none text-cafe-400 hover:bg-cafe-50 hover:text-cafe-700"
            aria-label="Close"
          >
            ×
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-4">
          {children}
        </div>
      </div>
    </div>
  )
}

export function ConnectionBadge({ connected }: { connected: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${
        connected ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
      }`}
      title={connected ? 'Live updates connected' : 'Reconnecting to live updates…'}
    >
      <span
        className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-500' : 'animate-pulse bg-amber-500'}`}
      />
      {connected ? 'Live' : 'Reconnecting'}
    </span>
  )
}

/**
 * The one PARCEL marker used by service, kitchen and the owner dashboard.
 * Solid amber-yellow with dark text: readable at a glance from across the pass
 * and clearly different from the green READY chip beside it.
 */
export function ParcelBadge({ className = '' }: { className?: string }) {
  return (
    <span
      className={`pill border border-gold-500 bg-gold-400 text-[#0b0b0d] ${className}`}
      title="Packed as a parcel"
    >
      Parcel
    </span>
  )
}

/** Green chip for a line the kitchen has already marked ready. */
export function ReadyBadge({ className = '' }: { className?: string }) {
  return (
    <span
      className={`pill border border-emerald-300 bg-emerald-400 text-[#04231a] ${className}`}
      title="The kitchen has marked this item ready"
    >
      Ready
    </span>
  )
}

export function Field({
  label,
  children,
  hint
}: {
  label: string
  children: ReactNode
  hint?: string
}) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-cafe-400">{hint}</span> : null}
    </label>
  )
}
