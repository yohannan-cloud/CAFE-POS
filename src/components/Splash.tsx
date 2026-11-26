import { useEffect, useState } from 'react'

const SEEN_KEY = 'jes-cafe:splash2'

/**
 * Opening splash: the JES Cafe emblem settles in, then the tagline fades up.
 * It is purely visual, disappears by itself in under three seconds, can be
 * tapped away, and never blocks the app behind it for longer than that.
 */
export function Splash() {
  const [show, setShow] = useState(() => {
    try {
      return sessionStorage.getItem(SEEN_KEY) !== '1'
    } catch {
      return true
    }
  })

  useEffect(() => {
    if (!show) return
    try {
      sessionStorage.setItem(SEEN_KEY, '1')
    } catch {
      // private mode: show it once per page load then
    }
    const timer = window.setTimeout(() => setShow(false), 2400)
    return () => window.clearTimeout(timer)
  }, [show])

  if (!show) return null

  return (
    <button
      type="button"
      aria-label="JES Cafe"
      onClick={() => setShow(false)}
      className="splash fixed inset-0 z-[100] flex w-full cursor-default flex-col items-center justify-center gap-5 bg-[#08080a] px-6 text-center"
    >
      <div className="splash-plate relative flex h-44 w-44 items-center justify-center overflow-hidden rounded-full border border-gold-500/70 bg-white p-3 shadow-[0_0_70px_rgba(212,189,134,0.28)] sm:h-52 sm:w-52">
        <span className="splash-ring absolute inset-0 rounded-full border border-gold-400/40" />
        <img
          src="/icons/splash-emblem.png"
          alt="JES Cafe emblem"
          className="h-full w-full rounded-full object-contain"
        />
      </div>
      <div className="space-y-3">
        <p className="splash-word text-2xl font-extrabold tracking-[0.24em] text-gold-300 sm:text-3xl">
          JES CAFÉ
        </p>
        <span className="splash-line mx-auto block h-px w-24 bg-gold-400/70" />
        <p className="splash-quote text-sm font-semibold italic tracking-wide text-white sm:text-base">
          “Crafted to serve, made to savor.”
        </p>
      </div>
    </button>
  )
}
