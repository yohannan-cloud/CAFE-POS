import { useEffect, useState } from 'react'
import type { Settings } from './types'
import { startOfDay } from './utils'

/**
 * Start of the current business day.
 *
 * Normally that is local midnight, so today's bills and counters empty out by
 * themselves at 12:00 AM. If the owner pressed "Reset day", the day starts at
 * that later moment instead. Nothing is ever deleted either way.
 */
export function dayStart(settings?: Settings | null, now: Date = new Date()): Date {
  const midnight = startOfDay(now)
  const manual = settings?.day_started_at ? new Date(settings.day_started_at) : null
  return manual && manual.getTime() > midnight.getTime() ? manual : midnight
}

/** The manual reset moment, but only if it happened today. */
export function todayResetTime(settings?: Settings | null, now: Date = new Date()): Date | null {
  const manual = settings?.day_started_at ? new Date(settings.day_started_at) : null
  if (!manual) return null
  return manual.getTime() > startOfDay(now).getTime() ? manual : null
}

/**
 * A clock that ticks while the app stays open, so "today" screens roll over to
 * the new day on their own even if nobody reloads the page.
 */
export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs)
    const refresh = () => setNow(new Date())
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [intervalMs])

  return now
}
