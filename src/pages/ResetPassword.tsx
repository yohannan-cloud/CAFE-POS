import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { msg } from '../lib/utils'
import { ErrorNote, Spinner } from '../components/UI'

/**
 * Opened from the "Forgot password?" link. Supabase signs the person in from
 * the email link, and this page sets the new password. It also works for a
 * signed-in owner who just wants a new password.
 */
export function ResetPassword() {
  const { session, profile, loading } = useAuth()
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (password.length < 8) {
      setError('Use at least 8 characters.')
      return
    }
    if (password !== again) {
      setError('The two passwords do not match.')
      return
    }
    setBusy(true)
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password })
      if (updateError) throw new Error(updateError.message)
      setDone(true)
      setPassword('')
      setAgain('')
    } catch (err) {
      setError(msg(err))
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-cafe-50 px-4">
        <Spinner label="Opening your reset link…" />
      </div>
    )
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
          <p className="mt-1 text-sm font-semibold text-cafe-500">Set a new password</p>
        </div>

        {!session ? (
          <div className="card space-y-3 p-5">
            <p className="text-base font-extrabold text-cafe-900">This link has expired</p>
            <p className="text-sm text-cafe-600">
              Password reset links work once and expire after a while. Ask for a fresh link from the
              sign-in screen.
            </p>
            <Link to="/login" className="btn-primary w-full">
              Back to sign in
            </Link>
          </div>
        ) : done ? (
          <div className="card space-y-3 p-5">
            <p className="text-base font-extrabold text-emerald-700">Password updated</p>
            <p className="text-sm text-cafe-600">
              Use the new password the next time you sign in.
            </p>
            <button
              type="button"
              onClick={() => navigate('/', { replace: true })}
              className="btn-primary w-full"
            >
              {profile ? 'Continue' : 'Go to sign in'}
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="card space-y-4 p-5">
            <p className="text-sm font-semibold text-cafe-600">
              Signed in as <span className="font-bold text-cafe-900">{session.user.email}</span>
            </p>
            <label className="block">
              <span className="label">New password</span>
              <input
                type="password"
                className="input"
                autoComplete="new-password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="At least 8 characters"
              />
            </label>
            <label className="block">
              <span className="label">Type it again</span>
              <input
                type="password"
                className="input"
                autoComplete="new-password"
                value={again}
                onChange={e => setAgain(e.target.value)}
                placeholder="Same password"
              />
            </label>
            <ErrorNote>{error}</ErrorNote>
            <button
              type="submit"
              disabled={busy || password.length === 0}
              className="btn-primary w-full py-3.5 text-base"
            >
              {busy ? 'Saving…' : 'Save new password'}
            </button>
          </form>
        )}

        <p className="mt-4 text-center text-xs leading-relaxed text-cafe-500">
          Staff accounts and passwords live in Supabase → Authentication. The owner can also reset
          any password from there.
        </p>
      </div>
    </div>
  )
}
