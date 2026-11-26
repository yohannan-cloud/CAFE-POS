import { supabase } from './supabase'
import type { Role } from './types'

/** Public half of the notification key pair (the private half lives on the server). */
const VAPID_PUBLIC_KEY =
  'BBjfDtqw5yXpVcmgOMZDQETdwefJdBV0Nbu2NtGUQYATBKC3B8_yMFAGKGhj7NLpZhqsh7btZjTu0hRE1fpsle8'

/** Remembers which physical phone/computer this is, so only that device is skipped. */
const DEVICE_KEY = 'jes-cafe:device'
/** Remembers that this phone wanted alerts, so a lost subscription is rebuilt. */
const WANTED_KEY = 'jes-cafe:push-wanted'
const BATCH = 30
const REGISTRATION_TIMEOUT_MS = 20000

export type PushState = 'on' | 'off' | 'denied' | 'unsupported' | 'error'

export interface PushPayload {
  title: string
  body: string
  /** Full list of lines, so the phone can show every item of a long order. */
  items?: string[]
  url?: string
  tag?: string
  /** When set, the database is asked first so the same order never rings twice. */
  orderId?: string
}

export interface PushResult {
  ok: boolean
  sent: number
  failed: number
  reason?: string
}

interface PushTarget {
  endpoint: string
  p256dh: string
  auth: string
}

function markWanted(on: boolean): void {
  try {
    if (on) localStorage.setItem(WANTED_KEY, '1')
    else localStorage.removeItem(WANTED_KEY)
  } catch {
    // private mode: nothing to remember
  }
}

function wanted(): boolean {
  try {
    return localStorage.getItem(WANTED_KEY) === '1'
  } catch {
    return false
  }
}

function keyBytes(base64: string): Uint8Array {
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY)
    if (!id) {
      id = crypto.randomUUID()
      localStorage.setItem(DEVICE_KEY, id)
    }
    return id
  } catch {
    return 'unknown-device'
  }
}

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
}

/** "2x Coffee, 1x Masala Chai +3 more" - the part that used to say "0 items". */
export function itemsSummary(items: { quantity: number; name: string }[], max = 6): string {
  const shown = items.slice(0, max).map(i => `${i.quantity}x ${i.name}`)
  const hidden = items.length - shown.length
  return shown.join(', ') + (hidden > 0 ? ` +${hidden} more` : '')
}

function friendlyDbError(message: string): string {
  if (/does not exist|schema cache|Could not find the (table|function)/i.test(message)) {
    return 'the notification database update has not been run yet (run 0009_push_targeting.sql)'
  }
  return message
}

/** Waits a bounded time for a worker to finish installing/activating. */
function waitForActive(registration: ServiceWorkerRegistration): Promise<boolean> {
  const worker = registration.active
  if (worker && worker.state === 'activated') return Promise.resolve(true)

  return new Promise<boolean>(resolve => {
    const timer = setTimeout(() => resolve(Boolean(registration.active)), REGISTRATION_TIMEOUT_MS)
    const watching = registration.installing ?? registration.waiting ?? worker
    if (!watching) {
      clearTimeout(timer)
      resolve(Boolean(registration.active))
      return
    }
    watching.addEventListener('statechange', () => {
      if (watching.state === 'activated' || watching.state === 'redundant') {
        clearTimeout(timer)
        resolve(watching.state === 'activated')
      }
    })
  })
}

/**
 * The service worker must be live before a browser can accept push. On a fresh
 * install it can still be downloading when the bell is tapped, so this waits,
 * then registers the worker itself rather than giving up.
 */
async function activeRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null

  const timeout = new Promise<null>(resolve => {
    setTimeout(() => resolve(null), REGISTRATION_TIMEOUT_MS)
  })
  const ready = (await Promise.race([navigator.serviceWorker.ready.catch(() => null), timeout])) as
    | ServiceWorkerRegistration
    | null
  if (ready?.active) return ready

  try {
    const existing =
      (await navigator.serviceWorker.getRegistration('/')) ??
      (await navigator.serviceWorker.getRegistration())
    if (existing) {
      const active = await waitForActive(existing)
      return active ? existing : null
    }
    const created = await navigator.serviceWorker.register('/sw.js', { scope: '/' })
    const active = await waitForActive(created)
    return active ? created : null
  } catch {
    return null
  }
}

async function currentUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getUser()
  return data.user?.id ?? null
}

async function saveSubscription(
  subscription: PushSubscription,
  role: Role
): Promise<{ ok: boolean; reason?: string }> {
  const userId = await currentUserId()
  if (!userId) return { ok: false, reason: 'sign in again, then tap the bell' }

  const json = subscription.toJSON()
  const p256dh = json.keys?.p256dh
  const auth = json.keys?.auth
  if (!p256dh || !auth) return { ok: false, reason: 'this browser gave no notification key' }

  const device = deviceId()
  const row = {
    user_id: userId,
    endpoint: subscription.endpoint,
    p256dh,
    auth,
    role,
    device_id: device,
    updated_at: new Date().toISOString()
  }

  let error = (
    await supabase.from('push_subscriptions').upsert(row, { onConflict: 'endpoint' })
  ).error

  if (error && /device_id/i.test(error.message)) {
    // 0007 has not been run yet: still register the phone so alerts keep working.
    const legacy = {
      user_id: userId,
      endpoint: subscription.endpoint,
      p256dh,
      auth,
      role,
      updated_at: row.updated_at
    }
    error = (await supabase.from('push_subscriptions').upsert(legacy, { onConflict: 'endpoint' }))
      .error
  }

  if (error) return { ok: false, reason: friendlyDbError(error.message) }

  // Browsers rotate endpoints now and then: forget the stale row for this phone.
  await supabase
    .from('push_subscriptions')
    .delete()
    .eq('user_id', userId)
    .eq('device_id', device)
    .neq('endpoint', subscription.endpoint)

  return { ok: true }
}

/**
 * Asks for permission once and saves this device for the given role. The reason
 * is returned so the owner can be told exactly what went wrong.
 */
export async function enablePush(
  role: Role
): Promise<{ state: PushState; reason?: string }> {
  if (!pushSupported()) {
    return { state: 'unsupported', reason: 'this browser cannot show pop-up alerts' }
  }
  try {
    const permission =
      Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission()

    if (permission === 'denied') {
      return { state: 'denied', reason: 'notifications are blocked for this site' }
    }
    if (permission !== 'granted') {
      return { state: 'off', reason: 'the permission question was dismissed' }
    }

    const registration = await activeRegistration()
    if (!registration) {
      return {
        state: 'error',
        reason: 'the app is still starting - close it, reopen it, then tap the bell'
      }
    }

    const existing = await registration.pushManager.getSubscription()
    const subscription =
      existing ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(VAPID_PUBLIC_KEY).buffer as ArrayBuffer
      }))

    const saved = await saveSubscription(subscription, role)
    if (saved.ok) markWanted(true)
    return saved.ok ? { state: 'on' } : { state: 'error', reason: saved.reason }
  } catch (error) {
    return {
      state: 'error',
      reason: error instanceof Error ? error.message : 'the browser refused to subscribe'
    }
  }
}

/** Turns notifications off on this device and forgets its subscription. */
export async function disablePush(): Promise<void> {
  if (!pushSupported()) return
  try {
    const registration = await activeRegistration()
    if (!registration) return
    const subscription = await registration.pushManager.getSubscription()
    if (!subscription) return
    const endpoint = subscription.endpoint
    await subscription.unsubscribe()
    markWanted(false)
    await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint)
  } catch {
    // nothing else to do
  }
}

/** Reads the current state for this device. */
export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  if (Notification.permission !== 'granted') return 'off'
  try {
    const registration = await activeRegistration()
    if (!registration) return 'off'
    const subscription = await registration.pushManager.getSubscription()
    return subscription ? 'on' : 'off'
  } catch {
    return 'off'
  }
}

/**
 * Re-saves (or rebuilds) the subscription this device should have: after a
 * browser restart, after the endpoint rotated, after the browser dropped the
 * subscription, or when the app comes back to the foreground.
 */
export async function syncPush(role: Role): Promise<void> {
  if (!pushSupported() || Notification.permission !== 'granted') return
  try {
    const registration = await activeRegistration()
    if (!registration) return

    const existing = await registration.pushManager.getSubscription()
    if (existing) {
      await saveSubscription(existing, role)
      return
    }

    // Still "on" for this phone but the browser forgot the subscription: put
    // it back so the next alert is not lost.
    if (!wanted()) return
    const rebuilt = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(VAPID_PUBLIC_KEY).buffer as ArrayBuffer
    })
    await saveSubscription(rebuilt, role)
  } catch {
    // best effort
  }
}

const PRUNE_KEY = 'jes-cafe:push-pruned'

/**
 * Once a day: forget subscriptions this account stopped refreshing long ago
 * (old phone, browser data cleared). Dead endpoints are also dropped by the
 * server the moment a push service answers 404/410.
 */
export async function pruneStalePush(): Promise<void> {
  if (!pushSupported() || Notification.permission !== 'granted') return
  try {
    const last = Number(localStorage.getItem(PRUNE_KEY) ?? 0)
    if (Date.now() - last < 24 * 60 * 60 * 1000) return
    localStorage.setItem(PRUNE_KEY, String(Date.now()))
    await supabase.rpc('push_prune_stale', { p_days: 45 })
  } catch {
    // the database may not have 0013 yet: alerts keep working either way
  }
}

async function deliver(rows: PushTarget[], payload: PushPayload): Promise<PushResult> {
  let sent = 0
  let failed = 0
  let reason: string | undefined
  const gone: string[] = []

  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH)
    try {
      const response = await fetch('/api/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Every alert asks the phone for a high-priority banner with sound.
        body: JSON.stringify({
          subscriptions: batch,
          payload: {
            urgency: 'high',
            requireInteraction: true,
            renotify: true,
            // Never silent: the phone must ring and show a banner.
            silent: false,
            ...payload
          }
        }),
        keepalive: true
      })
      const out = (await response.json().catch(() => null)) as
        | { sent?: number; failed?: number; gone?: string[]; error?: string }
        | null

      if (!response.ok) {
        failed += batch.length
        reason = out?.error ?? `the alert service answered ${response.status}`
        continue
      }

      sent += out?.sent ?? 0
      failed += out?.failed ?? 0
      if (Array.isArray(out?.gone)) gone.push(...out.gone)
    } catch {
      failed += batch.length
      reason = 'this device is offline'
    }
  }

  if (gone.length > 0) {
    void supabase
      .rpc('push_drop_dead', { p_endpoints: gone })
      .then(
        () => undefined,
        () => undefined
      )
  }

  if (sent > 0) return { ok: true, sent, failed }
  return {
    ok: false,
    sent,
    failed,
    reason: reason ?? 'the push service refused the alert - check that phone is online and alerts are on'
  }
}

/**
 * Rings the phones of the other side: the kitchen hears new orders, service
 * hears "ready". Returns what happened instead of failing silently.
 */
export type PushEvent = 'order_new' | 'order_ready' | 'order_edit'

export async function notifyEvent(
  event: PushEvent,
  payload: PushPayload,
  options: { force?: boolean } = {}
): Promise<PushResult> {
  if (!pushSupported()) {
    return { ok: false, sent: 0, failed: 0, reason: 'this device cannot send alerts' }
  }
  try {
    // The database trigger usually pushes first. If it already did, this app
    // stays quiet so the kitchen phone is not rung twice for one order. An
    // edited order can be edited again and again, so it is never claimed.
    // "Mark as ready" forces the send: the same tag replaces the banner on the
    // service phone, so a stale claim can never leave service un-alerted.
    if (!options.force && payload.orderId && event !== 'order_edit') {
      const claim = await supabase.rpc('push_claim', {
        p_order_id: payload.orderId,
        p_event: event
      })
      if (!claim.error && claim.data === false) {
        return { ok: true, sent: 0, failed: 0, reason: 'sent by the server' }
      }
      // Any claim error (offline moment, older database, temporary database
      // hiccup) must never stop the alert: ringing twice is better than a
      // kitchen phone that never hears the order.
    }

    let { data, error } = await supabase.rpc('push_subscriptions_for_event', {
      p_event: event,
      p_device_id: deviceId()
    })

    // Database without 0012: it does not know "order_edit" yet, but the phones
    // it should ring are exactly the new-order ones, so ask for those.
    if (error && event === 'order_edit' && /unknown notification event/i.test(error.message)) {
      const retry = await supabase.rpc('push_subscriptions_for_event', {
        p_event: 'order_new',
        p_device_id: deviceId()
      })
      data = retry.data
      error = retry.error
    }

    // Older database (0006 only): retry the call without the device id.
    if (error && /p_device_id|function|schema cache/i.test(error.message)) {
      const retry = await supabase.rpc('push_subscriptions_for_event', { p_event: event })
      data = retry.data
      error = retry.error
    }

    if (error) return { ok: false, sent: 0, failed: 0, reason: friendlyDbError(error.message) }

    const rows = (data ?? []) as PushTarget[]
    if (rows.length === 0) {
      return {
        ok: false,
        sent: 0,
        failed: 0,
        reason: 'no phone has turned alerts on for that role yet'
      }
    }

    return await deliver(rows, payload)
  } catch (error) {
    return {
      ok: false,
      sent: 0,
      failed: 0,
      reason: error instanceof Error ? error.message : 'notifications could not be sent'
    }
  }
}

/** Sends one alert to this phone only, so the owner can prove it rings. */
export async function sendTestPush(): Promise<PushResult> {
  if (!pushSupported()) {
    return { ok: false, sent: 0, failed: 0, reason: 'this browser cannot show alerts' }
  }

  let rows: PushTarget[] = []
  const mine = await supabase
    .from('push_subscriptions')
    .select('endpoint, p256dh, auth')
    .eq('device_id', deviceId())
    .limit(5)

  if (mine.error) {
    // 0007 not run: fall back to the devices saved for this login only.
    const userId = await currentUserId()
    if (!userId) {
      return { ok: false, sent: 0, failed: 0, reason: 'sign in again, then tap the bell' }
    }
    const fallback = await supabase
      .from('push_subscriptions')
      .select('endpoint, p256dh, auth')
      .eq('user_id', userId)
      .limit(5)
    rows = (fallback.data ?? []) as PushTarget[]
  } else {
    rows = (mine.data ?? []) as PushTarget[]
  }

  if (rows.length === 0) {
    return { ok: false, sent: 0, failed: 0, reason: 'this phone is not saved yet - tap the bell again' }
  }

  return deliver(rows, {
    title: 'JES Cafe alerts are on',
    body: 'This is how a new order will pop up on this phone.',
    url: '/',
    tag: 'jes-cafe-test'
  })
}
