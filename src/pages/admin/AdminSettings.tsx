import { useEffect, useState } from 'react'
import {
  getSettings,
  listRoleControls,
  listStaff,
  listTables,
  saveRoleControls,
  saveSettings,
  saveStaffLoginBlocked,
  setTableStatus,
  setUserRole
} from '../../lib/api'
import { useLiveQuery } from '../../lib/live'
import { useAuth } from '../../lib/auth'
import type { Role, RoleControls, Settings } from '../../lib/types'
import { roleLabel } from '../../lib/roles'
import { msg } from '../../lib/utils'
import { ErrorNote, Spinner } from '../../components/UI'

export function AdminSettings({ initial }: { initial: 'settings' | 'tables' }) {
  const [section, setSection] = useState(initial)
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setSection('settings')}
          className={`rounded-full px-3 py-1.5 text-xs font-bold ${
            section === 'settings' ? 'bg-gold-500 text-[#0b0b0d]' : 'bg-cafe-100 text-cafe-600'
          }`}
        >
          Cafe details
        </button>
        <button
          type="button"
          onClick={() => setSection('tables')}
          className={`rounded-full px-3 py-1.5 text-xs font-bold ${
            section === 'tables' ? 'bg-gold-500 text-[#0b0b0d]' : 'bg-cafe-100 text-cafe-600'
          }`}
        >
          Tables & staff
        </button>
      </div>
      {section === 'settings' ? <CafeSettings /> : <TablesAndStaff />}
    </div>
  )
}

function CafeSettings() {
  const settingsQ = useLiveQuery(getSettings)
  const [form, setForm] = useState<Settings | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (settingsQ.data) setForm(settingsQ.data)
  }, [settingsQ.data])

  if (!form) return <Spinner label="Loading settings…" />

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!form) return
    setBusy(true)
    setError(null)
    setSaved(false)
    try {
      await saveSettings({
        cafe_name: form.cafe_name.trim() || 'JES Cafe',
        address: form.address.trim(),
        phone: form.phone.trim(),
        tax_percent: Math.max(Number(form.tax_percent) || 0, 0),
        bill_prefix: form.bill_prefix.trim() || 'B',
        receipt_footer: form.receipt_footer.trim()
      })
      setSaved(true)
      settingsQ.reload()
    } catch (err) {
      setError(msg(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="card max-w-xl space-y-3 p-4">
      <label className="block">
        <span className="label">Cafe name</span>
        <input
          className="input"
          value={form.cafe_name}
          onChange={e => setForm({ ...form, cafe_name: e.target.value })}
        />
      </label>
      <label className="block">
        <span className="label">Address (printed on the receipt)</span>
        <input
          className="input"
          value={form.address}
          onChange={e => setForm({ ...form, address: e.target.value })}
        />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="label">Phone</span>
          <input
            className="input"
            value={form.phone}
            onChange={e => setForm({ ...form, phone: e.target.value })}
          />
        </label>
        <label className="block">
          <span className="label">Tax %</span>
          <input
            className="input"
            type="number"
            min="0"
            step="0.01"
            value={form.tax_percent}
            onChange={e => setForm({ ...form, tax_percent: Number(e.target.value) })}
          />
        </label>
      </div>
      <label className="block">
        <span className="label">Bill number prefix</span>
        <input
          className="input"
          value={form.bill_prefix}
          onChange={e => setForm({ ...form, bill_prefix: e.target.value })}
        />
      </label>
      <label className="block">
        <span className="label">Receipt footer</span>
        <textarea
          className="input min-h-[64px]"
          value={form.receipt_footer}
          onChange={e => setForm({ ...form, receipt_footer: e.target.value })}
        />
      </label>
      <p className="text-xs text-cafe-500">
        Tax percent is the default used on the billing screen. You can still change it per bill.
      </p>
      <ErrorNote>{error}</ErrorNote>
      {saved ? (
        <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">
          Settings saved.
        </p>
      ) : null}
      <button type="submit" disabled={busy} className="btn-primary">
        {busy ? 'Saving…' : 'Save settings'}
      </button>
    </form>
  )
}

const ROLES: Role[] = ['owner', 'service', 'kitchen']

function TablesAndStaff() {
  const tablesQ = useLiveQuery(listTables)
  const staffQ = useLiveQuery(listStaff)
  const controlsQ = useLiveQuery(listRoleControls)
  const settingsQ = useLiveQuery(getSettings)
  const { profile, refreshProfile } = useAuth()
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [controlBusy, setControlBusy] = useState<string | null>(null)
  const [controlError, setControlError] = useState<string | null>(null)
  // Owner-only staff sign-in switch: saved with its own Save button.
  const [loginChoice, setLoginChoice] = useState<boolean | null>(null)
  const [loginBusy, setLoginBusy] = useState(false)
  const [loginError, setLoginError] = useState<string | null>(null)
  const [loginSaved, setLoginSaved] = useState(false)

  const signInBlocked = loginChoice ?? settingsQ.data?.staff_login_blocked ?? false

  async function saveLoginSwitch() {
    setLoginBusy(true)
    setLoginError(null)
    setLoginSaved(false)
    try {
      await saveStaffLoginBlocked(signInBlocked)
      settingsQ.reload()
      setLoginSaved(true)
    } catch (e) {
      setLoginError(msg(e))
    } finally {
      setLoginBusy(false)
    }
  }

  const tables = tablesQ.data ?? []
  const staff = staffQ.data ?? []
  const staffControls = (controlsQ.data ?? []).filter(row => row.role !== 'owner')

  async function changeRole(userId: string, role: Role) {
    setBusyId(userId)
    setError(null)
    try {
      await setUserRole(userId, role)
      staffQ.reload()
      if (profile && profile.id === userId) await refreshProfile()
    } catch (e) {
      setError(msg(e))
    } finally {
      setBusyId(null)
    }
  }

  /** Owner switches: alerts and access for the service and kitchen roles. */
  async function toggleControl(
    row: RoleControls,
    patch: { alerts?: boolean; access?: boolean }
  ) {
    const key = `${row.role}:${patch.alerts !== undefined ? 'alerts' : 'access'}`
    setControlBusy(key)
    setControlError(null)
    try {
      await saveRoleControls(
        row.role,
        patch.alerts ?? row.alerts_enabled,
        patch.access ?? row.access_enabled
      )
      controlsQ.reload()
    } catch (e) {
      setControlError(msg(e))
    } finally {
      setControlBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <ErrorNote>{error ?? tablesQ.error ?? staffQ.error}</ErrorNote>

      <section className="space-y-2">
        <h2 className="text-sm font-extrabold uppercase tracking-wide text-cafe-600">Tables</h2>
        <div className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-3 sm:grid-cols-5">
          {tables.map(t => (
            <div
              key={t.id}
              className={`card p-2 text-center ${
                t.status === 'occupied' ? 'border-amber-300 bg-amber-50' : ''
              }`}
            >
              <p className="text-sm font-extrabold leading-tight">{t.label}</p>
              <p
                className={`text-[10px] font-bold uppercase ${
                  t.status === 'occupied' ? 'text-amber-700' : 'text-emerald-600'
                }`}
              >
                {t.status}
              </p>
              <button
                type="button"
                onClick={() => {
                  void setTableStatus(t.id, t.status === 'occupied' ? 'available' : 'occupied')
                    .then(() => tablesQ.reload())
                    .catch(e => setError(msg(e)))
                }}
                className="mt-1 w-full rounded-lg border border-cafe-200 px-1 py-1 text-[10px] font-bold uppercase text-cafe-600"
              >
                {t.status === 'occupied' ? 'Free' : 'Mark busy'}
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-extrabold uppercase tracking-wide text-cafe-600">Staff roles</h2>
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[420px] text-left text-sm">
            <thead className="bg-cafe-50 text-[11px] uppercase text-cafe-500">
              <tr>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Email</th>
                <th className="px-3 py-2">Role</th>
              </tr>
            </thead>
            <tbody>
              {staff.map(s => (
                <tr key={s.id} className="border-t border-cafe-100">
                  <td className="px-3 py-2 font-semibold">
                    {s.full_name || '—'}
                    {profile?.id === s.id ? (
                      <span className="ml-1 pill bg-cafe-100 text-cafe-600">you</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-cafe-500">{s.email ?? '—'}</td>
                  <td className="px-3 py-2">
                    <select
                      className="input py-1.5 text-sm"
                      value={s.role}
                      disabled={busyId === s.id || profile?.id === s.id}
                      onChange={e => void changeRole(s.id, e.target.value as Role)}
                    >
                      {ROLES.map(r => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
              {staff.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-3 py-6 text-center text-cafe-400">
                    No staff accounts yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-cafe-500">
          Create new logins in Supabase → Authentication → Users (email + password). Each new
          account automatically appears here — set its role to Kitchen, Service or Owner.
        </p>
      </section>

      {profile?.role === 'owner' ? (
        <section className="card space-y-3 p-3">
          <div>
            <h2 className="text-sm font-extrabold uppercase tracking-wide text-cafe-600">
              Staff sign-in
            </h2>
            <p className="text-xs font-semibold text-cafe-500">
              Owner only. Force every service and kitchen phone out right now, or let them back
              in. Nothing changes until you press Save.
            </p>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setLoginChoice(true)
                setLoginSaved(false)
              }}
              className={`rounded-xl border px-3 py-2 text-xs font-bold ${
                signInBlocked
                  ? 'border-red-400 bg-red-50 text-red-700'
                  : 'border-cafe-300 bg-cafe-100 text-cafe-500'
              }`}
            >
              Force logout staff
            </button>
            <button
              type="button"
              onClick={() => {
                setLoginChoice(false)
                setLoginSaved(false)
              }}
              className={`rounded-xl border px-3 py-2 text-xs font-bold ${
                !signInBlocked
                  ? 'border-emerald-400 bg-emerald-50 text-emerald-800'
                  : 'border-cafe-300 bg-cafe-100 text-cafe-500'
              }`}
            >
              Allow staff re-login
            </button>
          </div>

          <p className="rounded-xl bg-cafe-50 px-3 py-2 text-xs font-semibold text-cafe-500">
            {signInBlocked
              ? 'Staff cannot sign in while this is saved. Your owner login keeps working.'
              : 'Staff can sign in normally.'}
          </p>

          <ErrorNote>{loginError}</ErrorNote>
          {loginSaved ? (
            <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">
              Saved. Every staff phone follows within a second.
            </p>
          ) : null}

          <button
            type="button"
            onClick={() => void saveLoginSwitch()}
            disabled={loginBusy || settingsQ.loading}
            className="btn-primary"
          >
            {loginBusy ? 'Saving…' : 'Save'}
          </button>
        </section>
      ) : null}

      <section className="card space-y-2 p-3">
        <div>
          <h2 className="text-sm font-extrabold uppercase tracking-wide text-cafe-600">
            Staff controls
          </h2>
          <p className="text-xs font-semibold text-cafe-500">
            Mute a role's phone alerts, or pause their access to the app. Every phone follows
            within a second; your own access and alerts are never affected.
          </p>
        </div>

        {staffControls.length === 0 ? (
          <p className="rounded-xl border border-dashed border-cafe-200 px-3 py-3 text-xs font-semibold text-cafe-400">
            {controlsQ.loading
              ? 'Loading switches…'
              : 'Run jes-cafe-owner-controls.sql in Supabase → SQL Editor to switch these on.'}
          </p>
        ) : (
          staffControls.map(row => (
            <div
              key={row.role}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cafe-100 bg-cafe-100 px-3 py-2"
            >
              <div className="min-w-0">
                <p className="text-sm font-extrabold text-cafe-900">{roleLabel(row.role)}</p>
                <p className="text-[11px] font-semibold text-cafe-500">
                  {row.alerts_enabled ? 'Alerts on' : 'Alerts muted'} ·{' '}
                  {row.access_enabled ? 'Can use the app' : 'Access paused'}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  disabled={controlBusy !== null}
                  onClick={() => void toggleControl(row, { alerts: !row.alerts_enabled })}
                  className={`btn-sm rounded-lg border px-3 py-1.5 text-xs font-bold ${
                    row.alerts_enabled
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {controlBusy === `${row.role}:alerts`
                    ? 'Saving…'
                    : row.alerts_enabled
                      ? 'Alerts on'
                      : 'Alerts off'}
                </button>
                <button
                  type="button"
                  disabled={controlBusy !== null}
                  onClick={() => void toggleControl(row, { access: !row.access_enabled })}
                  className={`btn-sm rounded-lg border px-3 py-1.5 text-xs font-bold ${
                    row.access_enabled
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {controlBusy === `${row.role}:access`
                    ? 'Saving…'
                    : row.access_enabled
                      ? 'Access on'
                      : 'Access blocked'}
                </button>
              </div>
            </div>
          ))
        )}

        <ErrorNote>{controlError ?? controlsQ.error}</ErrorNote>
      </section>
    </div>
  )
}
