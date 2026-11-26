import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { onAlert, publishAlert, type CafeAlert } from '../lib/alerts'

/**
 * Foreground alerts. Two things land here:
 *   1. The live order channel (new order, edited order, "ready", item ready,
 *      order completed) - so the kitchen / service / owner screen rings and
 *      shows a banner the moment something happens, whether or not a phone
 *      push arrives.
 *   2. A push handed over by the service worker while the app is open and on
 *      screen, so the same alert is not shown twice.
 *
 * Alerts are queued, never replaced: when five things happen in a row the
 * staff still sees every one, with a "+N more" counter.
 */
export function PushAlerts() {
  const navigate = useNavigate()
  const [queue, setQueue] = useState<CafeAlert[]>([])
  const alert = queue[0] ?? null

  useEffect(() => {
    const off = onAlert(next => {
      setQueue(current => [...current, next].slice(-6))
    })
    return off
  }, [])

  // Every banner gets its own screen time; the next one follows.
  useEffect(() => {
    if (!alert) return
    const timer = window.setTimeout(() => setQueue(current => current.slice(1)), 12000)
    return () => window.clearTimeout(timer)
  }, [alert])

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return

    const onMessage = (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; title?: string; body?: string; items?: string[]; url?: string; tag?: string }
        | undefined
      if (!data) return

      if (data.type === 'jes-push') {
        // Tell the service worker the alert is on screen, so it does not show
        // its own pop-up for the same order.
        const port = event.ports?.[0]
        if (port) {
          try {
            port.postMessage({ type: 'jes-push-shown' })
          } catch {
            // the fallback pop-up will cover it
          }
        }
        publishAlert({
          title: data.title || 'JES Cafe',
          body: data.body || '',
          items: Array.isArray(data.items) ? data.items : [],
          url: data.url || '/',
          tag: data.tag || 'jes-cafe'
        })
        return
      }

      // A subscription that was rebuilt by the browser is saved again as soon
      // as the app is in front, so closed-app alerts keep arriving.
      if (data.type === 'jes-push-resubscribed') {
        window.dispatchEvent(new Event('jes-push-resubscribed'))
      }
    }

    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [])

  if (!alert) return null

  const waiting = queue.length - 1

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="fixed inset-x-0 top-0 z-[80] px-3 pt-[max(0.5rem,env(safe-area-inset-top))]"
    >
      <div className="mx-auto flex max-w-md items-start gap-3 rounded-2xl border-2 border-amber-400 bg-cafe-100 p-3 shadow-2xl">
        <span className="mt-0.5 text-xl leading-none">🔔</span>
        <button
          type="button"
          onClick={() => {
            const target = alert.url
            setQueue([])
            navigate(target)
          }}
          className="min-w-0 flex-1 text-left"
        >
          <p className="text-sm font-extrabold leading-tight text-cafe-900">{alert.title}</p>
          {alert.items.length > 0 ? (
            <ul className="mt-1 space-y-0.5 text-xs font-semibold text-cafe-700">
              {alert.items.slice(0, 8).map((item, i) => (
                <li key={`${item}-${i}`}>{item}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-xs font-semibold text-cafe-700">{alert.body}</p>
          )}
          <p className="mt-1 text-[11px] font-bold uppercase tracking-wide text-amber-700">
            Tap to open
            {waiting > 0 ? ` · +${waiting} more alert${waiting === 1 ? '' : 's'}` : ''}
          </p>
        </button>
        <button
          type="button"
          aria-label="Dismiss alert"
          onClick={() => setQueue(current => current.slice(1))}
          className="shrink-0 rounded-lg px-2 py-1 text-lg font-bold leading-none text-cafe-400"
        >
          ×
        </button>
      </div>
    </div>
  )
}
