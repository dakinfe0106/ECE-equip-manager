import { apiBaseUrl } from '../../api'
import { fetchCsrfToken } from '../auth/api'
import { sessionFetch } from '../auth/sessionFetch'

export interface TechnicianProfile {
  username: string
  first_name: string
  last_name: string
  email: string
  role: 'TECHNICIAN'
  role_label: string
}

export type ProfileUpdate = Pick<TechnicianProfile, 'first_name' | 'last_name' | 'email'>

export class SettingsRequestError extends Error {
  readonly status: number
  readonly fields: Record<string, string[]>

  constructor(status: number, message: string, fields: Record<string, string[]> = {}) {
    super(message)
    this.name = 'SettingsRequestError'
    this.status = status
    this.fields = fields
  }
}

async function errorFromResponse(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({})) as Record<string, unknown>
  const fields: Record<string, string[]> = {}
  for (const [key, value] of Object.entries(body)) {
    if (Array.isArray(value)) fields[key] = value.filter((item): item is string => typeof item === 'string')
  }
  const detail = typeof body.detail === 'string' ? body.detail : fallback
  return new SettingsRequestError(response.status, detail, fields)
}

export async function getTechnicianProfile(): Promise<TechnicianProfile> {
  const response = await sessionFetch(`${apiBaseUrl}/auth/profile/`, { credentials: 'include' })
  if (!response.ok) throw await errorFromResponse(response, 'Could not load your profile.')
  return response.json() as Promise<TechnicianProfile>
}

export async function updateTechnicianProfile(profile: ProfileUpdate): Promise<TechnicianProfile> {
  const csrfToken = await fetchCsrfToken()
  const response = await sessionFetch(`${apiBaseUrl}/auth/profile/`, {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrfToken },
    body: JSON.stringify(profile),
  })
  if (!response.ok) throw await errorFromResponse(response, 'Could not save your profile.')
  return response.json() as Promise<TechnicianProfile>
}

export async function changeTechnicianPassword(payload: {
  current_password: string
  new_password: string
  confirm_password: string
}): Promise<void> {
  const csrfToken = await fetchCsrfToken()
  const response = await sessionFetch(`${apiBaseUrl}/auth/password/change/`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrfToken },
    body: JSON.stringify(payload),
  })
  if (!response.ok) throw await errorFromResponse(response, 'Could not change your password.')
}
