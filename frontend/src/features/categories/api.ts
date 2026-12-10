import { apiBaseUrl } from '../../api'
import { sessionFetch } from '../auth/sessionFetch'

export interface Category {
  category_id: number
  name: string
  is_deleted: boolean
  equipment_type_count: number
}

export interface EquipmentType {
  type_id: number
  name: string
  description: string
  is_deleted: boolean
  active_asset_count: number
  category: { category_id: number; name: string }
}

// 'false' = active records, 'true' = soft-deleted records, 'all' = both.
export type DeletedFilter = 'false' | 'true' | 'all'

// Choices for the "Show:" dropdown.
export const showOptions: { value: DeletedFilter; label: string }[] = [
  { value: 'false', label: 'Active Records' },
  { value: 'true', label: 'Deleted Records' },
  { value: 'all', label: 'All Records' },
]

export interface CategoryQuery {
  deleted?: DeletedFilter
  search?: string
}

export class CategoryRequestError extends Error {
  readonly status: number

  constructor(status: number, message = `Category request failed (${status})`) {
    super(message)
    this.name = 'CategoryRequestError'
    this.status = status
  }
}

async function responseError(response: Response, action: string): Promise<CategoryRequestError> {
  let message = `${action} failed (HTTP ${response.status}).`
  try {
    const body: unknown = await response.json()
    if (typeof body === 'object' && body !== null) {
      const values = Object.values(body)
      const firstMessage = values
        .flatMap((value) => Array.isArray(value) ? value : [value])
        .find((value): value is string => typeof value === 'string')
      if (firstMessage) message = firstMessage
    }
  } catch {
    // Keep the explicit HTTP failure if the server response has no JSON body.
  }
  return new CategoryRequestError(response.status, message)
}

// Business endpoints need the Django session cookie, so requests include credentials.
async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await sessionFetch(`${apiBaseUrl}${path}`, {
    credentials: 'include',
    signal,
  })
  if (!response.ok) {
    throw await responseError(response, 'Category request')
  }
  return response.json() as Promise<T>
}

function getCsrfToken(): string | undefined {
  if (typeof document === 'undefined') return undefined
  return document.cookie
    .split('; ')
    .find((cookie) => cookie.startsWith('csrftoken='))
    ?.slice('csrftoken='.length)
}

async function postLifecycle<T>(path: string, action: string): Promise<T> {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  const csrfToken = getCsrfToken()
  if (csrfToken) headers.set('X-CSRFToken', decodeURIComponent(csrfToken))

  const response = await sessionFetch(`${apiBaseUrl}${path}`, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: '{}',
  })
  if (!response.ok) throw await responseError(response, action)
  return response.json() as Promise<T>
}

// Turns a failed request into a short message for the person using the page.
export function describeCategoryError(error: unknown, what: string): string {
  if (error instanceof CategoryRequestError) {
    if (error.status === 403) {
      return `You do not have permission to view ${what}, or your session has expired.`
    }
    if (error.status === 404) {
      return `We couldn't find ${what}.`
    }
    return `Could not load ${what} (error ${error.status}).`
  }
  return `Could not reach the server to load ${what}.`
}

export function fetchCategories(
  { deleted = 'false', search = '' }: CategoryQuery = {},
  signal?: AbortSignal,
): Promise<Category[]> {
  const params = new URLSearchParams({ deleted })
  if (search.trim()) {
    params.set('search', search.trim())
  }
  return getJson<Category[]>(`/categories/summary/?${params}`, signal)
}

export function fetchCategoryEquipmentTypes(
  id: string,
  signal?: AbortSignal,
  { deleted = 'false', search = '' }: CategoryQuery = {},
): Promise<EquipmentType[]> {
  const params = new URLSearchParams({ deleted })
  if (search.trim()) params.set('search', search.trim())
  return getJson<EquipmentType[]>(
    `/categories/${encodeURIComponent(id)}/equipment-types/?${params}`,
    signal,
  )
}

export function archiveCategory(id: number): Promise<Category> {
  return postLifecycle(`/categories/${id}/archive/`, 'Category archive')
}

export function restoreCategory(id: number): Promise<Category> {
  return postLifecycle(`/categories/${id}/restore/`, 'Category restoration')
}

export function archiveEquipmentType(id: number): Promise<EquipmentType> {
  return postLifecycle(`/equipment-types/${id}/archive/`, 'Equipment type archive')
}

export function restoreEquipmentType(id: number): Promise<EquipmentType> {
  return postLifecycle(`/equipment-types/${id}/restore/`, 'Equipment type restoration')
}
