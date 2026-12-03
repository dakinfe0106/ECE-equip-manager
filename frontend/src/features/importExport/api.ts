import { apiBaseUrl } from '../../api'
import { fetchCsrfToken } from '../auth/api'
import { sessionFetch } from '../auth/sessionFetch'

export type ExportRecord = 'inventory' | 'lending'

const exportPaths: Record<ExportRecord, string> = {
  inventory: 'assets/export/',
  lending: 'loans/export/',
}

export class ExportRequestError extends Error {
  readonly status: number

  constructor(status: number) {
    super(status === 403
      ? 'Sign in or ask for access to export records.'
      : 'Could not export records. Please try again.')
    this.name = 'ExportRequestError'
    this.status = status
  }
}

export async function fetchRecordsExport(record: ExportRecord, signal?: AbortSignal): Promise<Blob> {
  const response = await sessionFetch(`${apiBaseUrl}/${exportPaths[record]}`, {
    credentials: 'include', signal,
  })
  if (!response.ok) throw new ExportRequestError(response.status)
  return response.blob()
}

export interface ImportSummary {
  totals: { rows: number; added: number; skipped: number; rejected: number; repairs: number }
  categories_created: string[]
  types_created: { category: string; name: string }[]
  sheets: { name: string; added: number; skipped: number; rejected: number }[]
  groups: { category: string; type: string; added: number; skipped: number }[]
  flagged: { sheet: string; row: number; name: string; asset_identifier: string | null; reason: string }[]
  rejected: { sheet: string; row: number; reason: string }[]
}

const IMPORT_FAILED = 'Could not import records. Please try again.'

export class ImportRequestError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ImportRequestError'
    this.status = status
  }
}

async function importErrorMessage(response: Response): Promise<string> {
  if (response.status === 403) return 'Sign in or ask for access to import records.'
  if (response.status !== 400) return IMPORT_FAILED
  const body: unknown = await response.json().catch(() => null)
  if (body && typeof body === 'object') {
    for (const field of ['file', 'repair_technician_id']) {
      const messages = (body as Record<string, unknown>)[field]
      if (Array.isArray(messages) && typeof messages[0] === 'string') return messages[0]
    }
  }
  return IMPORT_FAILED
}

async function postImport(
  path: string, file: File, repairTechnicianId?: number, signal?: AbortSignal,
): Promise<ImportSummary> {
  const form = new FormData()
  form.append('file', file)
  if (repairTechnicianId !== undefined) form.append('repair_technician_id', String(repairTechnicianId))
  let response: Response
  try {
    response = await sessionFetch(`${apiBaseUrl}/${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-CSRFToken': await fetchCsrfToken() },
      body: form,
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ImportRequestError(0, IMPORT_FAILED)
  }
  if (!response.ok) throw new ImportRequestError(response.status, await importErrorMessage(response))
  return response.json()
}

export function validateImport(file: File, repairTechnicianId?: number, signal?: AbortSignal): Promise<ImportSummary> {
  return postImport('assets/import/validate/', file, repairTechnicianId, signal)
}

export function confirmImport(file: File, repairTechnicianId?: number, signal?: AbortSignal): Promise<ImportSummary> {
  return postImport('assets/import/', file, repairTechnicianId, signal)
}
