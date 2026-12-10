import type { CurrentUser } from '../../features/auth/api'

type UserRole = CurrentUser['role']
export type NavigationIcon = 'dashboard' | 'assets' | 'lending' | 'borrowers' | 'maintenance' | 'analytics' | 'import' | 'users' | 'settings'

interface NavigationItem {
  label: string
  path: string
  icon: NavigationIcon
  roles: readonly UserRole[]
  group: 'workspace' | 'technician'
  inProgress?: boolean
}

const technicianRoles: readonly UserRole[] = ['TECHNICIAN']

export const navigationItems: readonly NavigationItem[] = [
  { label: 'Dashboard', path: '/', icon: 'dashboard', roles: technicianRoles, group: 'workspace' },
  { label: 'Assets', path: '/assets', icon: 'assets', roles: technicianRoles, group: 'workspace' },
  { label: 'Lending', path: '/loans', icon: 'lending', roles: technicianRoles, group: 'workspace' },
  { label: 'Borrowers', path: '/borrowers', icon: 'borrowers', roles: technicianRoles, group: 'workspace' },
  { label: 'Maintenance', path: '/maintenance', icon: 'maintenance', roles: technicianRoles, group: 'workspace', inProgress: true },
  { label: 'Analytics', path: '/analytics', icon: 'analytics', roles: technicianRoles, group: 'workspace' },
  { label: 'Import & Export', path: '/import-export', icon: 'import', roles: technicianRoles, group: 'workspace' },
  { label: 'Settings', path: '/settings', icon: 'settings', roles: technicianRoles, group: 'workspace' },
  { label: 'Technician Accounts', path: '/users', icon: 'users', roles: technicianRoles, group: 'technician' },
]
