import type { Role } from './types'

export function homePath(role: Role): string {
  if (role === 'owner') return '/owner'
  if (role === 'kitchen') return '/kitchen'
  return '/staff'
}

export function roleLabel(role: Role): string {
  if (role === 'owner') return 'Owner'
  if (role === 'kitchen') return 'Kitchen'
  return 'Service staff'
}
