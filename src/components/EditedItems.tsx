import type { OrderChanges } from '../lib/types'
import { ParcelBadge } from './UI'
import { adjustmentLines, hasItemChanges } from '../lib/orderChanges'
import { clockTime } from '../lib/utils'

export type EditLineBucket = 'added' | 'increased'

interface Props {
  changes: OrderChanges
  orderId: string
  busy?: string | null
  /** Kitchen: the block is shown, but only service ticks the extra lines. */
  readOnly?: boolean
  /** Item names (lower-case) that are packed as parcels, for the badge. */
  parcelNames?: ReadonlySet<string>
  onToggle?: (bucket: EditLineBucket, index: number, served: boolean) => void
}

/**
 * The extra / increased lines of an edited order, each with its own \"served\"
 * tick so the added tea can go out before the rest. Shared by the kitchen board
 * and the service screens so all three roles see the same thing.
 */
export function EditedItems({
  changes,
  orderId,
  busy,
  readOnly = false,
  parcelNames,
  onToggle
}: Props) {
  const when = changes.at ? clockTime(changes.at) : null

  if (!hasItemChanges(changes)) {
    return (
      <p className="rounded-lg bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800">
        Edited — no item changes{when ? ` at ${when}` : ''}.
      </p>
    )
  }

  const lines = [
    ...changes.added.map((line, index) => ({ bucket: 'added' as const, index, line })),
    ...changes.increased.map((line, index) => ({ bucket: 'increased' as const, index, line }))
  ]
  const adjustments = adjustmentLines(changes)

  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-2">
      <p className="text-[11px] font-extrabold uppercase tracking-wide text-amber-800">
        Edited — what changed
      </p>

      {lines.length > 0 ? (
        <ul className="mt-1 space-y-1 text-sm">
          {lines.map(({ bucket, index, line }) => {
            const key = `${orderId}:${bucket}:${index}`
            const isParcel = parcelNames?.has(line.name.trim().toLowerCase()) ?? false
            const body = (
              <>
                <span
                  className={`font-extrabold ${
                    line.served ? 'text-cafe-400 line-through' : 'text-emerald-800'
                  }`}
                >
                  +{line.quantity}× {line.name}
                  <span className="ml-1 text-[11px] font-bold uppercase text-amber-700">
                    {bucket === 'added' ? 'new' : 'extra'}
                  </span>
                  {isParcel ? <ParcelBadge className="ml-1 align-middle" /> : null}
                </span>
                {line.served ? (
                  <span className="ml-auto pill shrink-0 bg-emerald-100 text-emerald-800">
                    served
                  </span>
                ) : null}
              </>
            )

            return (
              <li key={key}>
                {readOnly ? (
                  <div className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-600" />
                    {body}
                  </div>
                ) : (
                  <label className="flex cursor-pointer items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600"
                      checked={line.served === true}
                      disabled={busy === key}
                      onChange={e => onToggle?.(bucket, index, e.target.checked)}
                    />
                    {body}
                  </label>
                )}
              </li>
            )
          })}
        </ul>
      ) : null}

      {adjustments.length > 0 ? (
        <p className="mt-1 text-xs font-bold text-red-700">
          {lines.length > 0 ? 'Also: ' : ''}
          {adjustments.join(' · ')}
        </p>
      ) : null}

      <p className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-amber-700">
        {changes.by ? `By ${changes.by}` : 'Edited'}
        {when ? ` · ${when}` : ''}
      </p>
    </div>
  )
}
