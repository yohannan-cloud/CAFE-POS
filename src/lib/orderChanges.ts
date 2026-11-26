import type { OrderChangeLine, OrderChanges, OrderItem } from './types'

/** One line of an order, as it was or as it was saved. */
export interface SnapshotLine {
  id?: string
  name: string
  quantity: number
}

/** Two identical lines folded into one, for the owner's summary view. */
export interface GroupedItem {
  name: string
  note: string | null
  quantity: number
  total: number
  parcel: boolean
  served: boolean
  ready: boolean
}

/**
 * Folds identical lines together for the OWNER dashboard only: same dish and
 * same instruction ("2x Bru Coffee") on one row, so the bill is easy to read
 * whether a cup was ordered at the start or added later. The kitchen board and
 * the service screens deliberately keep those lines apart - a cup added after
 * the kitchen started is a separate job with its own ticks.
 */
export function groupOrderItems(items: OrderItem[]): GroupedItem[] {
  const groups = new Map<string, GroupedItem>()
  for (const item of items) {
    const note = (item.note ?? '').trim()
    const key = `${item.name.trim().toLowerCase()}|${note.toLowerCase()}`
    const found = groups.get(key)
    if (found) {
      found.quantity += item.quantity
      found.total += item.price * item.quantity
      found.parcel = found.parcel || item.parcel
      found.served = found.served && item.served
      found.ready = found.ready && item.status === 'ready'
      continue
    }
    groups.set(key, {
      name: item.name,
      note: note || null,
      quantity: item.quantity,
      total: item.price * item.quantity,
      parcel: item.parcel,
      served: item.served,
      ready: item.status === 'ready'
    })
  }
  return [...groups.values()]
}

const empty = (): OrderChanges => ({
  added: [],
  increased: [],
  decreased: [],
  removed: []
})

/**
 * Compares the order the kitchen already had with the order just saved, so the
 * difference can be shown instead of only a final list. Lines are matched by
 * their database id only: a brand-new line stays new, never merged into an
 * older line with the same name.
 */
export function diffOrderItems(previous: SnapshotLine[], next: SnapshotLine[]): OrderChanges {
  const changes = empty()
  const used = new Set<number>()

  for (const line of next) {
    // Only a row's own id counts as the same dish. A line without an id is a
    // brand-new order item, even when it carries the same name as an old line:
    // merging it would tick the new cup of coffee as already ready.
    const index = line.id ? previous.findIndex(p => p.id === line.id) : -1

    if (index < 0) {
      changes.added.push({ name: line.name, quantity: line.quantity })
      continue
    }

    used.add(index)
    const before = previous[index]
    if (line.quantity > before.quantity) {
      changes.increased.push({
        name: line.name,
        quantity: line.quantity - before.quantity,
        now: line.quantity
      })
    } else if (line.quantity < before.quantity) {
      changes.decreased.push({
        name: line.name,
        quantity: before.quantity - line.quantity,
        now: line.quantity
      })
    }
  }

  previous.forEach((p, i) => {
    if (!used.has(i)) changes.removed.push({ name: p.name, quantity: p.quantity })
  })

  return changes
}

/** "+1× Normal Coffee (now 2×)" — the lines the kitchen must start cooking. */
export function highlightLines(changes: OrderChanges): string[] {
  return [
    ...changes.added.map(l => `+${l.quantity}× ${l.name}`),
    ...changes.increased.map(
      l => `+${l.quantity}× ${l.name}${l.now !== undefined ? ` (now ${l.now}×)` : ''}`
    )
  ]
}

/** "−1× Parcel (now 1×)", "1× Mineral Water removed" — shown smaller. */
export function adjustmentLines(changes: OrderChanges): string[] {
  return [
    ...changes.decreased.map(
      l => `−${l.quantity}× ${l.name}${l.now !== undefined ? ` (now ${l.now}×)` : ''}`
    ),
    ...changes.removed.map(l => `${l.quantity}× ${l.name} removed`)
  ]
}

export function hasItemChanges(changes: OrderChanges): boolean {
  return (
    changes.added.length > 0 ||
    changes.increased.length > 0 ||
    changes.decreased.length > 0 ||
    changes.removed.length > 0
  )
}

/** Where each edited line lives in the real order_items table. */
export interface EditLineTargets {
  added: Map<number, string>
  increased: Map<number, string>
}

/**
 * Splits order lines for display: originals stay in the top list at their
 * pre-edit quantity; extra/increased lines appear only in the edited section.
 * It also maps every edited line to the real order_items row it describes, so
 * "served" is read from - and written to - that one row everywhere.
 */
export function splitForDisplay<
  T extends { id: string; name: string; quantity: number; created_at?: string }
>(
  items: T[],
  changes: OrderChanges | null | undefined
): { original: (T & { originalQty: number })[]; addedIds: Set<string>; targets: EditLineTargets } {
  const addedIds = new Set<string>()
  const targets: EditLineTargets = { added: new Map(), increased: new Map() }
  if (!changes) {
    return { original: items.map(i => ({ ...i, originalQty: i.quantity })), addedIds, targets }
  }

  // A row is "new" when it was created at the moment of the last edit. That is
  // what stops an added cup of coffee from borrowing the older coffee row (and
  // its served tick) just because the two lines share a name.
  const editedAt = changes.at ? new Date(changes.at).getTime() : null
  const created = (item: T): number => {
    const t = item.created_at ? new Date(item.created_at).getTime() : NaN
    return Number.isFinite(t) ? t : 0
  }
  const bornAfterEdit = (item: T): boolean =>
    editedAt !== null && Number.isFinite(editedAt) && created(item) >= editedAt - 2000
  // Newest first: the freshly added row is the newest row of that name.
  const newestFirst = [...items].sort((a, b) => created(b) - created(a))

  changes.added.forEach((line, index) => {
    const k = line.name.trim().toLowerCase()
    const sameName = newestFirst.filter(
      i => !addedIds.has(i.id) && i.name.trim().toLowerCase() === k
    )
    const item = sameName.find(bornAfterEdit) ?? sameName[0]
    if (!item) return
    addedIds.add(item.id)
    targets.added.set(index, item.id)
  })

  // Increased lines: the extra plates belong to the older saved row.
  const used = new Set(addedIds)
  changes.increased.forEach((line, index) => {
    const k = line.name.trim().toLowerCase()
    const sameName = newestFirst.filter(
      i => !used.has(i.id) && i.name.trim().toLowerCase() === k
    )
    const item = sameName.find(i => !bornAfterEdit(i)) ?? sameName[0]
    if (!item) return
    used.add(item.id)
    targets.increased.set(index, item.id)
  })

  // Increased lines: show the pre-increase quantity in the top list.
  const incByName = new Map<string, number[]>()
  for (const l of changes.increased) {
    const k = l.name.trim().toLowerCase()
    const arr = incByName.get(k) ?? []
    arr.push(l.quantity)
    incByName.set(k, arr)
  }

  const original = items
    .filter(i => !addedIds.has(i.id))
    .map(item => {
      const k = item.name.trim().toLowerCase()
      const deltas = incByName.get(k)
      let originalQty = item.quantity
      if (deltas && deltas.length > 0) {
        const delta = deltas.shift()!
        originalQty = Math.max(1, item.quantity - delta)
      }
      return { ...item, originalQty }
    })

  return { original, addedIds, targets }
}

/**
 * The edited summary must show the same state as the real order item, never a
 * separate copy saved in edit_changes (that copy is what used to get stuck).
 */
export function withServedFromItems<
  T extends { id: string; name: string; quantity: number; served: boolean; served_at?: string | null }
>(items: T[], changes: OrderChanges): OrderChanges {
  const { targets } = splitForDisplay(items, changes)
  const merge = (lines: OrderChangeLine[], map: Map<number, string>): OrderChangeLine[] =>
    lines.map((line, index) => {
      const id = map.get(index)
      const item = id ? items.find(i => i.id === id) : undefined
      if (!item) return line
      const next: OrderChangeLine = { ...line, served: item.served }
      if (item.served_at) next.served_at = item.served_at
      else delete next.served_at
      return next
    })
  return {
    ...changes,
    added: merge(changes.added, targets.added),
    increased: merge(changes.increased, targets.increased)
  }
}

/** The real order item behind one checkbox in the edited summary. */
export function editLineItemId<T extends { id: string; name: string; quantity: number }>(
  items: T[],
  changes: OrderChanges | null | undefined,
  bucket: 'added' | 'increased',
  index: number
): string | null {
  if (!changes) return null
  return splitForDisplay(items, changes).targets[bucket].get(index) ?? null
}

/** Every line on the order has been ticked ready by the kitchen. */
export function allItemsReady(items: { status: 'pending' | 'ready' }[]): boolean {
  return items.length > 0 && items.every(i => i.status === 'ready')
}

/** Every line has been handed to the customer by service staff. */
export function allItemsServed(items: { served: boolean }[]): boolean {
  return items.length > 0 && items.every(i => i.served)
}

/** One-line recap for a notification body. */
export function changesHeadline(changes: OrderChanges): string {
  const highlights = highlightLines(changes)
  if (highlights.length > 0) return highlights.join(', ')
  const adjustments = adjustmentLines(changes)
  if (adjustments.length > 0) return adjustments.join(', ')
  return 'order details changed'
}

function lines(raw: unknown): OrderChangeLine[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap(entry => {
    if (!entry || typeof entry !== 'object') return []
    const row = entry as Record<string, unknown>
    const name = typeof row.name === 'string' ? row.name : ''
    const quantity = Number(row.quantity)
    if (!name || !Number.isFinite(quantity) || quantity <= 0) return []
    const now = Number(row.now)
    const line: OrderChangeLine = { name, quantity: Math.round(quantity) }
    if (Number.isFinite(now)) line.now = Math.round(now)
    if (row.served === true) line.served = true
    if (typeof row.served_at === 'string' && row.served_at) line.served_at = row.served_at
    return [line]
  })
}

/**
 * Reads the `edit_changes` value saved by the database. A database without
 * 0014 returns nothing, and the kitchen card then simply shows the "Edited"
 * badge as before.
 */
export function parseOrderChanges(raw: unknown): OrderChanges | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  const parsed: OrderChanges = {
    added: lines(row.added),
    increased: lines(row.increased),
    decreased: lines(row.decreased),
    removed: lines(row.removed)
  }
  if (typeof row.by === 'string' && row.by.trim()) parsed.by = row.by.trim()
  if (typeof row.at === 'string' && row.at.trim()) parsed.at = row.at
  const version = Number(row.version)
  if (Number.isFinite(version)) parsed.version = Math.round(version)
  return parsed
}
