import { apiBaseUrl } from '../../api'

export interface CurrentUser {
  id: number
  username: string
  first_name: string
  last_name: string
  email: string
  role: 'TECHNICIAN' | 'FACULTY' | 'ADMINISTRATOR'
  role_label: string
}

export function hasPermission(user: CurrentUser | null, permission: string): boolean {
  if (
    permission === 'lending.view_borrower'
    || permission === 'lending.view_loan'
    || permission === 'lending.add_loan'
  ) {
    return user?.role === 'TECHNICIAN' || user?.role === 'ADMINISTRATOR'
  }

  const inventoryMatch =
    /^inventory\.(view|add|change|delete)_(asset|category|equipmenttype)$/.exec(
      permission,
    )
  const maintenanceMatch =
    /^maintenance\.(view|add|change)_maintenancerecord$/.exec(permission)

  if (inventoryMatch) {
    const [, action] = inventoryMatch
    if (action === 'view') {
      return (
        user?.role === 'TECHNICIAN'
        || user?.role === 'FACULTY'
        || user?.role === 'ADMINISTRATOR'
      )
    }
    return (
      (action === 'add' || action === 'change' || action === 'delete')
      && (user?.role === 'TECHNICIAN' || user?.role === 'ADMINISTRATOR')
    )
  }

  if (maintenanceMatch) {
    return user?.role === 'TECHNICIAN' || user?.role === 'ADMINISTRATOR'
  }

  return false
}

export class AuthError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'AuthError'
    this.status = status
  }
}

export async function fetchCsrfToken(): Promise<string> {
  const response = await fetch(`${apiBaseUrl}/auth/csrf/`, { credentials: 'include' })
  if (!response.ok) throw new AuthError(response.status, 'Could not prepare a secure request. Please try again.')
  const body: { csrfToken: string } = await response.json()
  return body.csrfToken
}

export async function fetchCurrentUser(): Promise<CurrentUser | null> {
  const response = await fetch(`${apiBaseUrl}/auth/me/`, { credentials: 'include' })
  if (response.status === 403) return null
  if (!response.ok) throw new AuthError(response.status, 'Could not check your session. Please try again.')
  return response.json()
}

async function postAuth(action: 'login' | 'logout', body?: { username: string; password: string }) {
  const csrfToken = await fetchCsrfToken()
  const response = await fetch(`${apiBaseUrl}/auth/${action}/`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrfToken },
    body: JSON.stringify(body ?? {}),
  })
  if (!response.ok) {
    const message = response.status === 400 && action === 'login'
      ? 'Incorrect username or password.'
      : response.status === 403
        ? 'Your security token could not be verified. Please try again.'
        : `Could not ${action === 'login' ? 'sign in' : 'sign out'}. Please try again.`
    throw new AuthError(response.status, message)
  }
  return response
}

async function postPasswordReset(path: string, body: Record<string, string>): Promise<{ detail: string }> {
  const csrfToken = await fetchCsrfToken()
  const response = await fetch(`${apiBaseUrl}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrfToken },
    body: JSON.stringify(body),
  })
  const result = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) {
    const detail = typeof result.detail === 'string'
      ? result.detail
      : Object.values(result).flatMap((value) => Array.isArray(value) ? value : []).find((value): value is string => typeof value === 'string')
    throw new AuthError(response.status, detail ?? 'Could not process the password request. Please try again.')
  }
  return result as { detail: string }
}

export function requestPasswordReset(email: string): Promise<{ detail: string }> {
  return postPasswordReset('/auth/password/reset/', { email })
}

export function confirmPasswordReset(payload: {
  uid: string
  token: string
  new_password: string
  confirm_password: string
}): Promise<{ detail: string }> {
  return postPasswordReset('/auth/password/reset/confirm/', payload)
}

export async function signIn(username: string, password: string): Promise<CurrentUser> {
  const response = await postAuth('login', { username: username.trim(), password })
  const user: CurrentUser = await response.json()
  // Django rotates the token on login; do not retain the pre-login token.
  await fetchCsrfToken()
  return user
}

export async function signOut(): Promise<void> {
  await postAuth('logout')
}

export function describeAuthError(error: unknown): string {
  return error instanceof AuthError ? error.message : 'Could not reach the server. Please try again.'
}
