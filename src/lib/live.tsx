import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { msg } from './utils'

interface LiveState {
  /** Bumps after a batch of database changes. */
  tick: number
  /** The tables that changed in this tick (or `*` for "refetch everything"). */
  tables: ReadonlySet<string>
  connected: boolean
}

const LiveContext = createContext<LiveState>({
  tick: 0,
  tables: new Set<string>(['*']),
  connected: false
})

const WATCHED_TABLES = [
  'orders',
  'order_items',
  'cafe_tables',
  'menu_items',
  'menu_categories',
  'bills',
  'payments',
  'expenses',
  'settings',
  'role_controls'
]

/**
 * One realtime channel for the whole app. Any database change bumps `tick`
 * and every screen refetches through useLiveQuery, so all devices stay in
 * sync without a manual refresh. The changed table names travel with the tick
 * so a screen only refetches the data it actually shows.
 */
export function LiveProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ tick: number; tables: Set<string> }>({
    tick: 0,
    tables: new Set<string>(['*'])
  })
  const [subscribed, setSubscribed] = useState(false)
  // Ticking several items quickly used to refetch the whole list once per row.
  // One short batch keeps the screens fast on a busy kitchen.
  const pending = useRef<Set<string>>(new Set())
  const queued = useRef<number | null>(null)

  const bump = useCallback((table?: string) => {
    pending.current.add(table ?? '*')
    if (queued.current !== null) return
    queued.current = window.setTimeout(() => {
      queued.current = null
      const tables = new Set(pending.current)
      pending.current.clear()
      setState(s => ({ tick: s.tick + 1, tables }))
    }, 180)
  }, [])

  const [online, setOnline] = useState<boolean>(
    typeof navigator === 'undefined' ? true : navigator.onLine
  )

  useEffect(() => {
    let channel: RealtimeChannel = supabase.channel('cafe-live')

    for (const table of WATCHED_TABLES) {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        () => bump(table)
      )
    }

    channel.subscribe(status => {
      if (status === 'SUBSCRIBED') {
        setSubscribed(true)
        bump()
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        setSubscribed(false)
      }
    })

    const onOnline = () => {
      setOnline(true)
      bump()
    }
    const onOffline = () => setOnline(false)
    const onVisible = () => {
      if (document.visibilityState === 'visible') bump()
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onVisible)
      if (queued.current !== null) window.clearTimeout(queued.current)
      void supabase.removeChannel(channel)
    }
  }, [bump])

  // If the live socket drops (weak kitchen Wi-Fi), a slow poll still keeps the
  // owner dashboard and the staff screens in step until the socket returns.
  useEffect(() => {
    if (subscribed || !online) return
    const id = window.setInterval(() => bump(), 15_000)
    return () => window.clearInterval(id)
  }, [subscribed, online, bump])

  return (
    <LiveContext.Provider value={{ tick: state.tick, tables: state.tables, connected: subscribed && online }}>
      {children}
    </LiveContext.Provider>
  )
}

export function useLive(): LiveState {
  return useContext(LiveContext)
}

/**
 * Fetch helper that re-runs when the live channel reports a change in one of
 * `tables` (omit it to refetch on any change). `deps` lets a screen refetch for
 * its own filter changes.
 */
export function useLiveQuery<T>(loader: () => Promise<T>, deps: unknown[] = [], tables: string[] = []) {
  const { tick, tables: changed } = useLive()
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [nonce, setNonce] = useState(0)
  const loaderRef = useRef(loader)
  loaderRef.current = loader
  const first = useRef(true)

  useEffect(() => {
    const relevant =
      first.current || tables.length === 0 || changed.has('*') || tables.some(t => changed.has(t))
    if (!relevant) return
    first.current = false

    let alive = true
    setLoading(true)
    loaderRef
      .current()
      .then(result => {
        if (!alive) return
        setData(result)
        setError(null)
      })
      .catch(e => {
        if (alive) setError(msg(e))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, nonce, ...deps])

  const reload = useCallback(() => setNonce(n => n + 1), [])
  return { data, error, loading, reload }
}
