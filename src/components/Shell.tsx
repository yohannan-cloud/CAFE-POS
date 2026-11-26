import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useLive } from '../lib/live'
import { roleLabel } from '../lib/roles'
import { ConnectionBadge } from './UI'
import { NotificationsToggle } from './NotificationsToggle'

export function TopBar({
  title,
  subtitle,
  accent = 'gold'
}: {
  title: string
  subtitle?: string
  /** Service gets a distinct green edge so its screens are recognisable. */
  accent?: 'gold' | 'service'
}) {
  const { profile, signOut } = useAuth()
  const { connected } = useLive()
  const navigate = useNavigate()

  return (
    <header
      className={`sticky top-0 z-30 border-b bg-cafe-100/95 backdrop-blur ${
        accent === 'service' ? 'border-emerald-500/40' : 'border-cafe-100'
      }`}
    >
      <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 truncate text-base font-extrabold leading-tight text-cafe-900">
            {accent === 'service' ? (
              <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
            ) : null}
            {title}
          </p>
          <p
            className={`truncate text-[11px] font-bold uppercase tracking-wide ${
              accent === 'service' ? 'text-emerald-400' : 'text-cafe-400'
            }`}
          >
            {subtitle ?? (profile ? `${profile.full_name} · ${roleLabel(profile.role)}` : '')}
          </p>
        </div>
        <ConnectionBadge connected={connected} />
        <NotificationsToggle />
        <button
          type="button"
          onClick={() => {
            void signOut().then(() => navigate('/login', { replace: true }))
          }}
          className="btn-ghost btn-sm shrink-0 whitespace-nowrap"
        >
          Sign out
        </button>
      </div>
    </header>
  )
}

/**
 * One-tap mode switching between the service screen, the kitchen board and the
 * owner dashboard. Same account, same sign-in, same live data - only the
 * screen changes.
 */
export function ModeSwitch({
  links,
  hint = 'Switch mode'
}: {
  links: { to: string; label: string }[]
  hint?: string
}) {
  if (links.length === 0) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gold-600/40 bg-gold-400/10 px-4 py-2">
      <span className="min-w-0 text-xs font-semibold leading-snug text-gold-200">{hint}</span>
      <div className="flex shrink-0 gap-2">
        {links.map(link => (
          <NavLink
            key={link.to}
            to={link.to}
            className="rounded-lg bg-gold-400 px-3 py-1.5 text-xs font-extrabold text-[#0b0b0d] active:bg-gold-300"
          >
            {link.label} →
          </NavLink>
        ))}
      </div>
    </div>
  )
}

export function StaffShell() {
  const { profile } = useAuth()

  const switches = [
    { to: '/kitchen', label: 'Kitchen board' },
    ...(profile?.role === 'owner' ? [{ to: '/owner', label: 'Dashboard' }] : [])
  ]

  return (
    <div className="min-h-screen bg-cafe-50 pb-28">
      <TopBar title="Service" accent="service" />
      <ModeSwitch
        links={switches}
        hint="Taking orders? You are on the service screen. Switch to the kitchen board any time."
      />
      <main className="mx-auto max-w-6xl px-4 py-4">
        <Outlet />
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-cafe-100 bg-cafe-100 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2">
        <div className="mx-auto flex max-w-lg gap-2">
          <NavLink
            to="/staff"
            end
            className={({ isActive }) => `nav-btn ${isActive ? 'nav-btn-active' : ''}`}
          >
            <span className="text-lg leading-none">＋</span>
            New order
          </NavLink>
          <NavLink
            to="/staff/orders"
            className={({ isActive }) => `nav-btn ${isActive ? 'nav-btn-active' : ''}`}
          >
            <span className="text-lg leading-none">☰</span>
            Active orders
          </NavLink>
          <NavLink
            to="/staff/track"
            className={({ isActive }) => `nav-btn ${isActive ? 'nav-btn-active' : ''}`}
          >
            <span className="text-lg leading-none">✓</span>
            Order track
          </NavLink>
          {/* Service staff keep the daily snack counts here (0023). */}
          <NavLink
            to="/staff/stock"
            className={({ isActive }) => `nav-btn ${isActive ? 'nav-btn-active' : ''}`}
          >
            <span className="text-lg leading-none">▦</span>
            Snacks
          </NavLink>
        </div>
      </nav>
    </div>
  )
}
