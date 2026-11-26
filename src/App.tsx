import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useEffect, type ReactNode } from 'react'
import { AuthProvider, useAuth } from './lib/auth'
import { LiveProvider } from './lib/live'
import { ControlsProvider, useControls } from './lib/controls'
import { AlertEngine } from './lib/alerts'
import { homePath, roleLabel } from './lib/roles'
import { supabaseConfigured } from './lib/supabase'
import type { Role } from './lib/types'
import { StaffShell } from './components/Shell'
import { PushAlerts } from './components/PushAlerts'
import { Spinner } from './components/UI'
import { Splash } from './components/Splash'
import { getSettings } from './lib/api'
import { useLiveQuery } from './lib/live'
import { Login } from './pages/Login'
import { ResetPassword } from './pages/ResetPassword'
import { StaffNewOrder } from './pages/staff/StaffNewOrder'
import { StaffActiveOrders } from './pages/staff/StaffActiveOrders'
import { OrderTrack } from './pages/staff/OrderTrack'
import { DailyStock } from './pages/staff/DailyStock'
import { KitchenBoard } from './pages/kitchen/KitchenBoard'
import { OwnerHome } from './pages/owner/OwnerHome'
import { AdminPanel } from './pages/admin/AdminPanel'

function FullScreen({ children }: { children: ReactNode }) {
  return <div className="flex min-h-screen items-center justify-center px-6">{children}</div>
}

/**
 * Owner-only switch: while staff sign-in is paused, every signed-in service or
 * kitchen phone is signed out the moment the switch saves - on every device.
 */
function StaffLock() {
  const { profile, signOut } = useAuth()
  const settingsQ = useLiveQuery(getSettings, [], ['settings'])
  const blocked = settingsQ.data?.staff_login_blocked === true

  useEffect(() => {
    if (blocked && profile && profile.role !== 'owner') void signOut()
  }, [blocked, profile, signOut])

  return null
}

function AccessDenied({ role }: { role: Role }) {
  const { signOut } = useAuth()
  return (
    <FullScreen>
      <div className="card max-w-md space-y-3 p-6 text-center">
        <p className="text-3xl leading-none">🔒</p>
        <p className="text-lg font-extrabold text-cafe-900">Access paused by the owner</p>
        <p className="text-sm text-cafe-600">
          The owner has switched off access for {roleLabel(role)}. This screen opens again by
          itself the moment the owner turns it back on.
        </p>
        <button
          type="button"
          onClick={() => void signOut()}
          className="btn-ghost btn-sm mx-auto"
        >
          Sign out
        </button>
      </div>
    </FullScreen>
  )
}

function Guard({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { session, profile, loading, error } = useAuth()
  const { accessOn } = useControls()

  if (loading) return <FullScreen><Spinner label="Signing you in…" /></FullScreen>
  if (!session) return <Navigate to="/login" replace />
  if (!profile) {
    return (
      <FullScreen>
        <div className="card max-w-md p-6 text-center">
          <p className="text-lg font-bold text-cafe-900">Profile not found</p>
          <p className="mt-2 text-sm text-cafe-600">
            {error ?? 'This login has no staff profile yet. Ask the owner to create one.'}
          </p>
        </div>
      </FullScreen>
    )
  }
  // The owner can pause a whole role: their phones show this instead of the POS.
  if (profile.role !== 'owner' && !accessOn(profile.role)) {
    return <AccessDenied role={profile.role} />
  }
  if (roles && !roles.includes(profile.role)) {
    return <Navigate to={homePath(profile.role)} replace />
  }
  return <>{children}</>
}

function RoleHome() {
  const { profile, loading } = useAuth()
  if (loading) return <FullScreen><Spinner /></FullScreen>
  if (!profile) return <Navigate to="/login" replace />
  return <Navigate to={homePath(profile.role)} replace />
}

function SetupNotice() {
  return (
    <FullScreen>
      <div className="card max-w-xl space-y-3 p-6">
        <h1 className="text-xl font-extrabold text-cafe-900">Connect your database</h1>
        <p className="text-sm text-cafe-600">
          The app is ready but has no Supabase project configured yet. Create a project at
          supabase.com, run the SQL files in <code className="rounded bg-cafe-50 px-1">supabase/migrations</code>{' '}
          in order, then create a <code className="rounded bg-cafe-50 px-1">.env</code> file with:
        </p>
        <pre className="overflow-x-auto rounded-xl bg-cafe-900 p-3 text-xs text-cafe-50">{`VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-public-anon-key`}</pre>
        <p className="text-sm text-cafe-600">
          Restart the dev server afterwards. Full step-by-step instructions are in the project
          README.
        </p>
      </div>
    </FullScreen>
  )
}

export default function App() {
  if (!supabaseConfigured) return <SetupNotice />

  return (
    <AuthProvider>
      <Splash />
      <BrowserRouter>
        <LiveProvider>
          <ControlsProvider>
          {/* Foreground alerts (beep + top banner) for every screen, plus the
              owner's switches for staff alerts and access. */}
          <AlertEngine />
          <PushAlerts />
          <StaffLock />
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/reset-password" element={<ResetPassword />} />

            {/* Kitchen staff may step in here to take an order, then switch
                straight back to the kitchen board. */}
            <Route
              path="/staff"
              element={
                <Guard roles={['service', 'owner', 'kitchen']}>
                  <StaffShell />
                </Guard>
              }
            >
              <Route index element={<StaffNewOrder />} />
              <Route path="orders" element={<StaffActiveOrders />} />
              <Route path="track" element={<OrderTrack />} />
              <Route path="stock" element={<DailyStock />} />
            </Route>

            {/* Service staff may work the kitchen board during a rush, and the
                owner may open either screen. */}
            <Route
              path="/kitchen"
              element={
                <Guard roles={['kitchen', 'owner', 'service']}>
                  <KitchenBoard />
                </Guard>
              }
            />

            <Route
              path="/owner"
              element={
                <Guard roles={['owner']}>
                  <OwnerHome />
                </Guard>
              }
            />

            <Route
              path="/owner/admin"
              element={
                <Guard roles={['owner']}>
                  <AdminPanel />
                </Guard>
              }
            />

            <Route path="/" element={<RoleHome />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </ControlsProvider>
        </LiveProvider>
      </BrowserRouter>
    </AuthProvider>
  )
}
