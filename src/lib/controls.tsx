import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { listRoleControls } from './api'
import { useLiveQuery } from './live'
import type { Role, RoleControls } from './types'

interface ControlsValue {
  /** False only when the owner switched this role's phone alerts off. */
  alertsOn: (role: Role) => boolean
  /** False only when the owner paused this role's access. */
  accessOn: (role: Role) => boolean
  loaded: boolean
}

const ALL_ON: ControlsValue = {
  alertsOn: () => true,
  accessOn: () => true,
  loaded: false
}

const ControlsContext = createContext<ControlsValue>(ALL_ON)

/**
 * The owner's switches, read live. Before the database update is run (or while
 * the list is loading) everything counts as ON, so the app keeps working
 * exactly as it did before the controls existed.
 */
export function ControlsProvider({ children }: { children: ReactNode }) {
  const query = useLiveQuery(listRoleControls)

  const value = useMemo<ControlsValue>(() => {
    const rows = (query.data ?? []) as RoleControls[]
    if (rows.length === 0) return { ...ALL_ON, loaded: Boolean(query.data) }
    const map = new Map<Role, RoleControls>(rows.map(r => [r.role, r]))
    return {
      alertsOn: (role: Role) => map.get(role)?.alerts_enabled ?? true,
      accessOn: (role: Role) => map.get(role)?.access_enabled ?? true,
      loaded: true
    }
  }, [query.data])

  return <ControlsContext.Provider value={value}>{children}</ControlsContext.Provider>
}

export function useControls(): ControlsValue {
  return useContext(ControlsContext)
}
