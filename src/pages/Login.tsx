import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { getMyProfile } from '../lib/api'
import { homePath } from '../lib/roles'
import { supabase } from '../lib/supabase'
import { msg } from '../lib/utils'
import { ErrorNote } from '../components/UI'
import { InstallApp } from '../components/InstallApp'

type Mode = 'signin' | 'forgot'

export function Login() {
  const { signIn, session, profile } = useAuth()
  const navigate = useNavigate()
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)

  useEffect(() => {
    if (session && profile) navigate(homePath(profile.role), { replace: true })
  }, [session, profile, navigate])

  if (session && profile) return <Navigate to={homePath(profile.role)} replace />

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await signIn(email.trim(), password)
      // Owner switch: staff cannot sign in while it is on.
      const { data: locked } = await supabase
        .from('settings')
        .select('staff_login_blocked')
        .eq('id', 1)
        .maybeSingle()
      if (locked && (locked as { staff_login_blocked?: boolean }).staff_login_blocked) {
        const { data: auth } = await supabase.auth.getUser()
        const me = auth.user ? await getMyProfile(auth.user.id) : null
        if (!me || me.role !== 'owner') {
          await supabase.auth.signOut()
          setError('The owner has paused staff sign-in right now. Ask the owner to allow it again.')
          return
        }
      }
    } catch (err) {
      setError(msg(err))
    } finally {
      setBusy(false)
    }
  }

  async function sendReset(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const address = email.trim()
    if (!address) {
      setError('Type your email first.')
      return
    }
    setBusy(true)
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(address, {
        redirectTo: `${window.location.origin}/reset-password`
      })
      if (resetError) throw new Error(resetError.message)
      setSent(true)
    } catch (err) {
      setError(msg(err))
    } finally {
      setBusy(false)
    }
  }

  function backToSignIn() {
    setMode('signin')
    setSent(false)
    setError(null)
    setPassword('')
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-cafe-50 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <img
            src="/icons/emblem-gold.jpg"
            alt="JES Cafe"
            className="mx-auto mb-3 h-16 w-16 rounded-2xl object-cover"
          />
          <h1 className="text-2xl font-extrabold text-cafe-900">JES Cafe</h1>
          <p className="mt-1 text-sm font-semibold text-cafe-500">
            Orders, kitchen and billing in one place
          </p>
        </div>

        {mode === 'signin' ? (
          <form onSubmit={handleSubmit} className="card space-y-4 p-5">
            <div>
              <label className="label" htmlFor="email">
                Email
              </label>
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                className="input"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="you@cafe.com"
              />
            </div>
            <div>
              <label className="label" htmlFor="password">
                Password
              </label>
              <input
                id="password"
                type="password"
                required
                autoComplete="current-password"
                className="input"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="••••••••"
              />
            </div>

            <ErrorNote>{error}</ErrorNote>

            <button type="submit" disabled={busy} className="btn-primary w-full py-3.5 text-base">
              {busy ? 'Signing in…' : 'Sign in'}
            </button>

            <button
              type="button"
              onClick={() => {
                setMode('forgot')
                setError(null)
                setSent(false)
              }}
              className="w-full text-center text-xs font-bold text-cafe-600 underline underline-offset-2"
            >
              Forgot password?
            </button>
          </form>
        ) : (
          <form onSubmit={sendReset} className="card space-y-4 p-5">
            <div>
              <h2 className="text-lg font-extrabold text-cafe-900">Reset your password</h2>
              <p className="mt-1 text-sm font-semibold text-cafe-500">
                We email you a link to set a new one.
              </p>
            </div>

            {sent ? (
              <div className="space-y-2 rounded-xl bg-emerald-50 px-3 py-3 text-sm text-emerald-800">
                <p className="font-extrabold">Check your email</p>
                <p>
                  Open the link sent to <b>{email.trim()}</b> and set your new password. If it does
                  not arrive in a few minutes, check the spam folder.
                </p>
              </div>
            ) : (
              <>
                <label className="block">
                  <span className="label">Email</span>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    className="input"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="you@cafe.com"
                  />
                </label>
                <ErrorNote>{error}</ErrorNote>
                <button
                  type="submit"
                  disabled={busy || !email.trim()}
                  className="btn-primary w-full py-3.5 text-base"
                >
                  {busy ? 'Sending…' : 'Email me a reset link'}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={backToSignIn}
              className="w-full text-center text-xs font-bold text-cafe-600 underline underline-offset-2"
            >
              Back to sign in
            </button>

            <p className="rounded-xl bg-cafe-50 px-3 py-2 text-xs leading-relaxed text-cafe-600">
              No email set up? The owner can set a new password from Supabase → Authentication →
              Users, or by running <b>files/jes-cafe-owner-login.sql</b> in the SQL editor.
            </p>
          </form>
        )}

        <div className="mt-4">
          <InstallApp always />
        </div>

        <p className="mt-4 text-center text-xs leading-relaxed text-cafe-500">
          Staff accounts are created by the owner in Supabase → Authentication. Each account’s role
          decides whether it opens the service, kitchen or owner screen.
        </p>
      </div>
    </div>
  )
}
