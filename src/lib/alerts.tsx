import { useEffect, useRef } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { useAuth } from './auth'
import { useControls } from './controls'
import { getOrder, listActiveOrders } from './api'
import { deviceId, itemsSummary } from './push'
import { adjustmentLines, changesHeadline, highlightLines } from './orderChanges'
import type { Role } from './types'
import { chime, orderNo, tableTitle } from './utils'

export interface CafeAlert {
  title: string
  body: string
  items: string[]
  url: string
  tag: string
}

type Listener = (alert: CafeAlert) => void

const listeners = new Set<Listener>()
/** The same alert can arrive twice (live channel + phone push): one banner. */
const shown = new Map<string, number>()
/** Two alerts with exactly the same words within this window are duplicates. */
const SAME_ALERT_MS = 15000
/** An alert that arrives before the banner component is ready is kept here. */
let waitingAlerts: CafeAlert[] = []

export function onAlert(listener: Listener): () => void {
  listeners.add(listener)
  // Deliver anything that arrived during the first render instead of losing it.
  if (waitingAlerts.length > 0) {
    const waiting = waitingAlerts
    waitingAlerts = []
    waiting.forEach(alert => listener(alert))
  }
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Shows one banner and rings the chime. Repeated copies of the same alert are
 * dropped, but two different changes - even a second edit of the same order -
 * always get their own banner.
 */
export function publishAlert(alert: CafeAlert): void {
  const now = Date.now()
  const contentKey = `${alert.tag}\u0000${alert.title}\u0000${alert.body}`
  // The database push and the open app word the same event slightly
  // differently for very long orders, so the same tag + title within a few
  // seconds also counts as one alert.
  const tagKey = `${alert.tag}\u0000${alert.title}`
  for (const [seen, at] of shown) if (now - at > 60000) shown.delete(seen)
  const lastContent = shown.get(contentKey)
  if (lastContent !== undefined && now - lastContent < SAME_ALERT_MS) return
  const lastTag = shown.get(tagKey)
  if (lastTag !== undefined && now - lastTag < 4000) return
  shown.set(contentKey, now)
  shown.set(tagKey, now)
  chime()
  if (listeners.size === 0) {
    waitingAlerts = [...waitingAlerts, alert].slice(-5)
    return
  }
  listeners.forEach(listener => listener(alert))
}

type Row = Record<string, unknown>
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v))
const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v))

/** The moment of the last edit is what tells a real edit from a table move. */
function editStamp(changes: unknown): string {
  if (!changes || typeof changes !== 'object') return ''
  const at = (changes as Row).at
  return at === null || at === undefined ? '' : String(at)
}

function trimMap<K, V>(map: Map<K, V>, max: number): void {
  while (map.size > max) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

/** Orders / lines this phone just saved: it must never alert itself. */
const ownActions = new Map<string, number>()

/** Call right after this device saves a change to an order. */
export function markOwnAction(orderId: string): void {
  ownActions.set(orderId, Date.now())
}

/** Call right after this device ticks one line ready / served. */
export function markOwnItem(orderId: string, itemId: string): void {
  ownActions.set(itemKey(orderId, itemId), Date.now())
}

function itemKey(orderId: string, itemId: string): string {
  return `item:${orderId}:${itemId}`
}

function isOwnAction(key: string): boolean {
  const at = ownActions.get(key)
  if (at === undefined) return false
  if (Date.now() - at > 20000) {
    ownActions.delete(key)
    return false
  }
  return true
}

/**
 * Foreground alerts: watches the order and order-item tables directly on this
 * device, so the kitchen / service / owner screen rings and shows a banner the
 * moment a ticket changes - even if the phone push never arrives. It respects
 * the owner's switches and never alerts the phone that made the change.
 *
 * The realtime feed only guarantees the primary key in `old`, so the previous
 * status/version of each row is remembered here instead of being read from the
 * payload. That stops false "Order updated" / "Ready" banners.
 */
export function AlertEngine() {
  const { profile } = useAuth()
  const { alertsOn, accessOn } = useControls()
  const rules = useRef({ alertsOn, accessOn })
  rules.current = { alertsOn, accessOn }
  const role = profile?.role ?? null

  useEffect(() => {
    if (!role) return
    let alive = true
    const mine = deviceId()

    const orderSeen = new Map<string, { status: string; version: number; editAt: string }>()
    const itemSeen = new Map<string, { status: string; served: boolean }>()
    /** Orders already announced as fully served in this session. */
    const announced = new Set<string>()
    const servedTimers = new Map<string, number>()

    let channel: RealtimeChannel | null = null
    let retryTimer: number | null = null
    let attempts = 0
    let serial = 0
    let lastConnect = 0

    const mayHear = (targets: Role[]): boolean => {
      if (!targets.includes(role)) return false
      if (!rules.current.accessOn(role)) return false
      return rules.current.alertsOn(role)
    }

    const recallOrder = (id: string, status: string, version: number, editAt: string): void => {
      orderSeen.set(id, { status, version, editAt })
      trimMap(orderSeen, 400)
    }

    // ------------------------------------------------------------- new order
    const onOrderInsert = (payload: { new: unknown }): void => {
      const row = payload.new as Row
      const id = str(row.id)
      if (!id) return
      recallOrder(id, str(row.status), num(row.version), editStamp(row.edit_changes))
      if (row.status !== 'new') return
      if (row.actor_device && row.actor_device === mine) return
      if (!mayHear(['kitchen', 'owner'])) return
      void getOrder(id)
        .then(order => {
          if (!alive || !order) return
          const lines = order.order_items.map(i => `${i.quantity}x ${i.name}`)
          publishAlert({
            title: `New order · ${tableTitle(order)}`,
            body: `${itemsSummary(order.order_items)} · ${orderNo(order.order_number)}`,
            items: lines,
            url: '/kitchen',
            tag: `new-${id}`
          })
        })
        .catch(() => undefined)
    }

    // -------------------------------------------------------- order changed
    const onOrderUpdate = (payload: { new: unknown }): void => {
      const row = payload.new as Row
      const id = str(row.id)
      if (!id) return
      const status = str(row.status)
      const version = num(row.version)
      const editAt = editStamp(row.edit_changes)
      const before = orderSeen.get(id)
      recallOrder(id, status, version, editAt)
      // A new version can add lines that still need serving: allow a fresh
      // "order completed" banner when they are finished.
      if (before && version > before.version) announced.delete(id)

      if (row.actor_device && row.actor_device === mine) return
      if (isOwnAction(id)) return
      // First sight of an order: its transition happened before this screen was
      // listening, and the phone push (if any) already covers it.
      if (!before) return

      const becameReady = status === 'ready' && before.status !== 'ready'
      // version alone also moves on a table transfer, so it is not an edit.
      const edited =
        editAt !== '' &&
        editAt !== before.editAt &&
        (status === 'new' || status === 'confirmed')

      if (becameReady && mayHear(['service', 'owner'])) {
        void getOrder(id)
          .then(order => {
            if (!alive || !order) return
            publishAlert({
              title: `Ready — waiting for service · ${tableTitle(order)}`,
              body: `${itemsSummary(order.order_items)} · ${orderNo(order.order_number)} is ready to serve.`,
              items: order.order_items.map(i => `${i.quantity}x ${i.name}`),
              url: '/staff/track',
              tag: `ready-${id}`
            })
          })
          .catch(() => undefined)
        return
      }

      if (edited && mayHear(['kitchen', 'owner'])) {
        void getOrder(id)
          .then(order => {
            if (!alive || !order) return
            const changes = order.edit_changes
            const highlights = changes ? highlightLines(changes) : []
            const adjustments = changes ? adjustmentLines(changes) : []
            publishAlert({
              title: `Order updated · ${tableTitle(order)}`,
              body: changes
                ? `${changesHeadline(changes)} · ${orderNo(order.order_number)} changed, please re-check.`
                : `${orderNo(order.order_number)} changed, please re-check.`,
              items: [...highlights, ...adjustments],
              url: '/kitchen',
              tag: `edit-${id}`
            })
          })
          .catch(() => undefined)
      }
    }

    // ------------------------------------------- item ready / item served
    const scheduleServedCheck = (orderId: string): void => {
      const pending = servedTimers.get(orderId)
      if (pending) window.clearTimeout(pending)
      servedTimers.set(
        orderId,
        window.setTimeout(() => {
          servedTimers.delete(orderId)
          if (!alive || announced.has(orderId)) return
          void getOrder(orderId)
            .then(order => {
              if (!alive || !order || announced.has(orderId)) return
              if (order.status === 'completed' || order.status === 'cancelled') return
              if (order.order_items.length === 0) return
              if (!order.order_items.every(i => i.served)) return
              announced.add(orderId)
              if (!mayHear(['owner'])) return
              publishAlert({
                title: `Order completed · ${tableTitle(order)}`,
                body: `All items served · ${orderNo(order.order_number)} — ready to bill.`,
                items: order.order_items.map(i => `${i.quantity}x ${i.name}`),
                url: '/owner',
                tag: `served-${orderId}`
              })
            })
            .catch(() => undefined)
        }, 700)
      )
    }

    const onItemUpdate = (payload: { new: unknown }): void => {
      const row = payload.new as Row
      const id = str(row.id)
      const orderId = str(row.order_id)
      if (!id || !orderId) return

      const status = row.status === 'ready' ? 'ready' : 'pending'
      const served = row.served === true
      const before = itemSeen.get(id)
      itemSeen.set(id, { status, served })
      trimMap(itemSeen, 800)

      // An item changed before this screen was listening: no banner for it.
      if (!before) return
      if (isOwnAction(itemKey(orderId, id))) return

      if (status === 'ready' && before.status !== 'ready' && mayHear(['service', 'owner'])) {
        void getOrder(orderId)
          .then(order => {
            if (!alive || !order) return
            const item = order.order_items.find(i => i.id === id)
            if (!item) return
            publishAlert({
              title: `Item ready · ${tableTitle(order)}`,
              body: `${item.quantity}x ${item.name} is ready · ${orderNo(order.order_number)}`,
              items: [`${item.quantity}x ${item.name}`],
              url: '/staff/track',
              tag: `item-${id}`
            })
          })
          .catch(() => undefined)
      }

      if (served && !before.served) scheduleServedCheck(orderId)
      if (!served && before.served) announced.delete(orderId)
    }

    // ------------------------------------------------- realtime connection
    const connect = (): void => {
      if (!alive) return
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer)
        retryTimer = null
      }
      if (channel) {
        const old = channel
        channel = null
        void supabase.removeChannel(old)
      }
      lastConnect = Date.now()
      const next = supabase
        .channel(`cafe-alerts-${++serial}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'orders' },
          onOrderInsert
        )
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'orders' },
          onOrderUpdate
        )
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'order_items' },
          onItemUpdate
        )
      channel = next
      next.subscribe(status => {
        if (!alive) return
        if (status === 'SUBSCRIBED') {
          attempts = 0
          return
        }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          if (retryTimer !== null) return
          // Weak kitchen Wi-Fi: rebuild the socket instead of silently dying.
          const delay = Math.min(30000, 1500 * 2 ** attempts)
          attempts += 1
          retryTimer = window.setTimeout(() => {
            retryTimer = null
            connect()
          }, delay)
        }
      })
    }

    // Learn the current state once, so a real transition can be recognised even
    // if it is the first change seen since this screen opened.
    void listActiveOrders()
      .then(rows => {
        if (!alive) return
        for (const order of rows) {
          if (!orderSeen.has(order.id)) {
            orderSeen.set(order.id, {
              status: order.status,
              version: order.version,
              editAt: editStamp(order.edit_changes)
            })
          }
          for (const item of order.order_items) {
            if (!itemSeen.has(item.id)) {
              itemSeen.set(item.id, { status: item.status, served: item.served })
            }
          }
        }
        trimMap(orderSeen, 400)
        trimMap(itemSeen, 800)
      })
      .catch(() => undefined)

    connect()

    const wake = (): void => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return
      if (Date.now() - lastConnect < 3000) return
      if (channel && channel.state === 'joined') return
      connect()
    }
    const onOnline = (): void => wake()
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', wake)

    return () => {
      alive = false
      if (retryTimer !== null) window.clearTimeout(retryTimer)
      servedTimers.forEach(timer => window.clearTimeout(timer))
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', wake)
      if (channel) {
        const old = channel
        channel = null
        void supabase.removeChannel(old)
      }
    }
  }, [role])

  return null
}
