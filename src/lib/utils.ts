export function msg(e: unknown): string {
  if (e instanceof Error) return e.message
  if (typeof e === 'string') return e
  if (e && typeof e === 'object' && 'message' in e) {
    const m = (e as { message: unknown }).message
    if (typeof m === 'string') return m
  }
  return 'Something went wrong. Please try again.'
}

export function isConflict(e: unknown): boolean {
  return msg(e).includes('ORDER_CHANGED')
}

export const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100

/** ₹260 for whole amounts, ₹12.50 otherwise. */
export const money = (n: number): string => {
  const v = round2(n)
  return `₹${Number.isInteger(v) ? v.toFixed(0) : v.toFixed(2)}`
}

export const orderNo = (n: number): string => `#${String(n).padStart(4, '0')}`
export const billNo = (n: number, prefix = 'B'): string => `${prefix}-${String(n).padStart(5, '0')}`

/** Big, easy-to-read table heading for order cards ("TABLE 08"). */
export function tableTitle(order: { order_type: string; table_label: string | null }): string {
  if (order.order_type === 'takeaway') return 'TAKEAWAY'
  const label = (order.table_label ?? 'Table').trim()
  const upper = label.toUpperCase()
  return /^TABLE\b/.test(upper) ? upper : `TABLE ${upper}`
}

export const clockTime = (iso: string): string =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })

export const shortDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  })

export const minutesAgo = (iso: string): number =>
  Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))

/** Local yyyy-mm-dd (used for expense dates and report grouping). */
export function dayKey(d: Date = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function startOfDay(d: Date = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0)
}

export function startOfMonth(d: Date = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0)
}

export function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number)
  return new Date(y, (m || 1) - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
}

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return ''
  const s = String(value)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Download a CSV that Excel opens natively. */
export function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]): void {
  const body = rows.map(r => r.map(csvCell).join(',')).join('\r\n')
  const blob = new Blob(['\uFEFF' + body], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/**
 * One print action must print one copy. A screen can ask for the print dialog
 * twice for the same tap (an automatic print plus a button, or an effect that
 * runs again), so a second request within a couple of seconds is ignored.
 */
let lastPrintAt = 0
export function printOnce(): void {
  const now = Date.now()
  if (now - lastPrintAt < 2000) return
  lastPrintAt = now
  window.print()
}

export function printPage(): void {
  printOnce()
}

let audioCtx: AudioContext | null = null
let lastChime = 0
let beepEl: HTMLAudioElement | null = null
let soundReady = false

function audioCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null
  return window.AudioContext ?? null
}

/** The plain sound file: works even when the phone keeps Web Audio locked. */
function beepFile(): HTMLAudioElement | null {
  if (typeof window === 'undefined') return null
  try {
    beepEl = beepEl ?? new Audio('/beep.wav')
    beepEl.preload = 'auto'
    return beepEl
  } catch {
    return null
  }
}

function playFile(): void {
  const file = beepFile()
  if (!file) return
  try {
    file.muted = false
    file.currentTime = 0
    void file.play().catch(() => undefined)
  } catch {
    // nothing else to try
  }
}

/**
 * Phones refuse to play sound until they have seen a touch or a key press. This
 * runs on the first tap and again every time the screen wakes, so an alert that
 * arrives an hour later still rings instead of staying silent.
 */
export function unlockSound(): void {
  if (typeof window === 'undefined') return
  try {
    const Ctor = audioCtor()
    if (Ctor) {
      audioCtx = audioCtx ?? new Ctor()
      const ctx = audioCtx
      if (ctx.state === 'suspended') void ctx.resume()
      if (ctx.state === 'running') soundReady = true
      // A near-silent tick on a real gesture: this is what unlocks the audio.
      const gain = ctx.createGain()
      gain.gain.value = 0.0001
      const osc = ctx.createOscillator()
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start()
      osc.stop(ctx.currentTime + 0.02)
    }
    const file = beepFile()
    if (file) {
      // Muted play is always allowed; it primes the file for a real alert.
      file.muted = true
      void file
        .play()
        .then(() => {
          file.pause()
          file.muted = false
          soundReady = true
        })
        .catch(() => {
          file.muted = false
        })
    }
  } catch {
    // sound stays off; alerts still show on screen
  }
}

/** True once a tap has taught this phone that it may make a sound. */
export function soundUnlocked(): boolean {
  return soundReady
}

/** Call once at start-up: every first tap wakes the sound up. */
export function installSoundUnlock(): void {
  if (typeof window === 'undefined') return
  const wake = () => unlockSound()
  for (const event of ['pointerdown', 'touchstart', 'keydown', 'click'] as const) {
    window.addEventListener(event, wake, { passive: true })
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') unlockSound()
  })
  window.addEventListener('focus', wake)
  if (document.visibilityState === 'visible') unlockSound()
}

/**
 * Short two-tone chime for new orders and alerts. Two sources can report the
 * same order (the live list and the phone alert), so a second chime within a
 * couple of seconds is ignored: one alert, one sound.
 */
export function chime(): void {
  const stamp = Date.now()
  if (stamp - lastChime < 2500) return
  // The kitchen board's sound button also silences pop-up alert beeps.
  if (localStorage.getItem('cafe-kitchen-sound') === 'off') return
  lastChime = stamp

  let ctx: AudioContext | null = null
  try {
    const Ctor = audioCtor()
    if (!Ctor) {
      playFile()
      return
    }
    audioCtx = audioCtx ?? new Ctor()
    ctx = audioCtx
    if (ctx.state === 'suspended') void ctx.resume()
    const now = ctx.currentTime
    ;[880, 1180].forEach((freq, i) => {
      const osc = ctx!.createOscillator()
      const gain = ctx!.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      osc.connect(gain)
      gain.connect(ctx!.destination)
      const t = now + i * 0.18
      gain.gain.setValueAtTime(0.0001, t)
      gain.gain.exponentialRampToValueAtTime(0.22, t + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16)
      osc.start(t)
      osc.stop(t + 0.18)
    })

    // The phone may still hold the audio locked (screen just woke, tab was in
    // the background). The plain sound file rings instead.
    window.setTimeout(() => {
      if (ctx && ctx.state !== 'running') playFile()
    }, 200)
  } catch {
    playFile()
  }
}
