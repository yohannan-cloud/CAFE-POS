import { useEffect, useState } from 'react'
import { useAuth } from '../lib/auth'
import {
  disablePush,
  enablePush,
  pruneStalePush,
  pushState,
  sendTestPush,
  syncPush,
  type PushState
} from '../lib/push'

/**
 * 🔔 turns phone pop-up alerts on for this device (kitchen hears new orders,
 * service hears "ready"). The moment it is switched on, a test alert is sent so
 * the owner can see the pop-up working, and any failure is shown in words.
 */
export function NotificationsToggle() {
  const { profile } = useAuth()
  const [state, setState] = useState<PushState>('off')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [canRetest, setCanRetest] = useState(false)

  const role = profile?.role

  useEffect(() => {
    if (!role) return
    let alive = true
    void pushState().then(next => {
      if (alive) setState(next)
    })
    // Keep the saved phone up to date: browsers rotate subscriptions, and a
    // phone that comes back from sleep or the background may need re-saving.
    void syncPush(role)
    void pruneStalePush()

    const resync = () => {
      if (document.visibilityState === 'visible') void syncPush(role)
    }
    document.addEventListener('visibilitychange', resync)
    window.addEventListener('online', resync)
    window.addEventListener('focus', resync)
    // The browser rebuilt a subscription while the app was closed: save it.
    window.addEventListener('jes-push-resubscribed', resync)
    // A long shift with the app left open: refresh the saved phone every 6 h
    // so a closed app never stops getting alerts.
    const timer = window.setInterval(() => void syncPush(role), 6 * 60 * 60 * 1000)
    return () => {
      alive = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', resync)
      window.removeEventListener('online', resync)
      window.removeEventListener('focus', resync)
      window.removeEventListener('jes-push-resubscribed', resync)
    }
  }, [role])

  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => {
      setMessage(null)
      setCanRetest(false)
    }, 15000)
    return () => clearTimeout(timer)
  }, [message])

  if (!profile || state === 'unsupported') return null

  async function toggle() {
    if (!profile) return
    setBusy(true)
    setMessage(null)
    setCanRetest(false)
    try {
      if (state === 'on') {
        await disablePush()
        setState('off')
        setMessage('Alerts are off on this phone.')
        return
      }

      const result = await enablePush(profile.role)
      setState(result.state)

      if (result.state === 'on') {
        const test = await sendTestPush()
        setMessage(
          test.ok
            ? 'Alerts are on. A test pop-up should appear now — close the app and place an order from the other phone to confirm it rings.'
            : `Alerts are saved, but the test pop-up failed: ${test.reason ?? 'unknown reason'}.`
        )
        setCanRetest(!test.ok)
      } else if (result.state === 'denied') {
        setMessage(
          'Notifications are blocked for this site. Allow them in the browser (or phone) settings, then tap the bell again.'
        )
      } else if (result.state === 'error') {
        setMessage(`Could not turn alerts on: ${result.reason ?? 'unknown error'}.`)
      } else if (result.state === 'off' && result.reason) {
        setMessage(result.reason)
      }
    } finally {
      setBusy(false)
    }
  }

  async function retest() {
    setBusy(true)
    const test = await sendTestPush()
    setMessage(
      test.ok
        ? 'Test alert sent. It should appear on this phone within a second.'
        : `Test alert failed: ${test.reason ?? 'unknown reason'}.`
    )
    setBusy(false)
  }

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={busy}
        aria-label={state === 'on' ? 'Turn phone alerts off' : 'Turn phone alerts on'}
        title={state === 'on' ? 'Phone alerts are on' : 'Turn on phone alerts'}
        className={`btn-sm whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-[11px] font-bold ${
          state === 'on'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
            : 'border-cafe-200 bg-cafe-100 text-cafe-600'
        }`}
      >
        {state === 'on' ? '🔔' : '🔕'}
        <span className="ml-1 hidden sm:inline">{state === 'on' ? 'Alerts on' : 'Alerts off'}</span>
      </button>

      {message ? (
        <div className="absolute right-0 top-full z-40 mt-1 w-64 rounded-lg border border-amber-200 bg-amber-50 px-2 py-2 text-[11px] font-semibold leading-snug text-amber-900 shadow">
          <p>{message}</p>
          {canRetest ? (
            <button
              type="button"
              onClick={() => void retest()}
              disabled={busy}
              className="mt-1 rounded-md border border-amber-300 bg-cafe-100 px-2 py-1 text-[11px] font-bold text-amber-900"
            >
              {busy ? 'Sending…' : 'Send test again'}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
