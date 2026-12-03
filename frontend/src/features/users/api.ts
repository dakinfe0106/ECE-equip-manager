import { apiBaseUrl } from '../../api'
import { fetchCsrfToken } from '../auth/api'
import { sessionFetch } from '../auth/sessionFetch'

export interface TechnicianAccount {
  id: number
  username: string
  first_name: string
  last_name: string
  email: string
  role: 'TECHNICIAN'
  role_label: string
  is_active: boolean
}

export interface TechnicianAccountCreate {
  username: string
  first_name: string
  last_name: string
  email: string
  password: string
  confirm_password: string
}

export interface TechnicianAccountUpdate {
  first_name?: string
  last_name?: string
  email?: string
}

export class TechnicianAccountsError extends Error {
  readonly status: number
  readonly fields: Record<string, string[]>

  constructor(status: number, message: string, fields: Record<string, string[]> = {}) {
    super(message)
    this.name = 'TechnicianAccountsError'
    this.status = status
    this.fields = fields
  }
}

async function parseError(response: Response, fallback: string): Promise<TechnicianAccountsError> {
  const body = await response.json().catch(() => ({})) as Record<string, unknown>
  const fields: Record<string, string[]> = {}
  for (const [key, value] of Object.entries(body)) {
    if (Array.isArray(value)) fields[key] = value.filter((item): item is string => typeof item === 'string')
  }
  const detail = typeof body.detail === 'string' ? body.detail : Object.values(fields).flat()[0] ?? fallback
  return new TechnicianAccountsError(response.status, detail, fields)
}

export async function getTechnicianAccounts(): Promise<TechnicianAccount[]> {
  const response = await sessionFetch(`${apiBaseUrl}/technicians/`, { credentials: 'include' })
  if (!response.ok) throw await parseError(response, 'Could not load technician accounts.')
  return response.json() as Promise<TechnicianAccount[]>
}

export async function createTechnicianAccount(payload: TechnicianAccountCreate): Promise<TechnicianAccount> {
  const csrfToken = await fetchCsrfToken()
  const response = await sessionFetch(`${apiBaseUrl}/technicians/`, {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrfToken },
    body: JSON.stringify(payload),
  })
  if (!response.ok) throw await parseError(response, 'Could not create the technician account.')
  return response.json() as Promise<TechnicianAccount>
}

export async function updateTechnicianAccount(id: number, payload: TechnicianAccountUpdate): Promise<TechnicianAccount> {
  const csrfToken = await fetchCsrfToken()
  const response = await sessionFetch(`${apiBaseUrl}/technicians/${id}/`, {
    method: 'PATCH', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrfToken },
    body: JSON.stringify(payload),
  })
  if (!response.ok) throw await parseError(response, 'Could not update the technician account.')
  return response.json() as Promise<TechnicianAccount>
}

export async function deactivateTechnicianAccount(id: number): Promise<TechnicianAccount> {
  const csrfToken = await fetchCsrfToken()
  const response = await sessionFetch(`${apiBaseUrl}/technicians/${id}/deactivate/`, {
    method: 'POST', credentials: 'include',
    headers: { 'X-CSRFToken': csrfToken },
  })
  if (!response.ok) throw await parseError(response, 'Could not deactivate the technician account.')
  return response.json() as Promise<TechnicianAccount>
}

export async function restoreTechnicianAccount(id: number): Promise<TechnicianAccount> {
  const csrfToken = await fetchCsrfToken()
  const response = await sessionFetch(`${apiBaseUrl}/technicians/${id}/restore/`, {
    method: 'POST', credentials: 'include',
    headers: { 'X-CSRFToken': csrfToken },
  })
  if (!response.ok) throw await parseError(response, 'Could not restore the technician account.')
  return response.json() as Promise<TechnicianAccount>
}
