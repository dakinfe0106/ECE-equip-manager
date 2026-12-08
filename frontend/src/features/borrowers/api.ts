import { apiBaseUrl } from '../../api'
import { sessionFetch } from '../auth/sessionFetch'
import type { CertificationOption } from '../assets/api'
import type {
  BorrowerEligibilityStatus,
  BorrowerListStanding,
  BorrowerFilters,
  DamageWarningLevel,
} from './types'

interface BorrowerIdentityRecord {
  borrower_id: number
  unb_id: string
  display_name?: string
  first_name: string
  last_name: string
  username: string
}

export interface BorrowerRecord extends BorrowerIdentityRecord {
  active_loans_count: number
  eligibility_status: BorrowerEligibilityStatus
  standing: BorrowerListStanding
}

export interface BorrowerDetailsRecord extends BorrowerIdentityRecord {
  active_loans_count: number
  eligibility_status: BorrowerEligibilityStatus
  standing: BorrowerListStanding
  negligent_damage_flag: boolean
  unresolved_damage_flag_count: number
  damage_warning_level: DamageWarningLevel
  damage_eligible: boolean
  is_manual_enrollment: boolean
  certifications: CertificationOption[]
}

export interface BorrowerCreateInput {
  unb_id: string
  display_name: string
  certification_ids?: number[]
}

export interface BorrowerUpdateInput {
  display_name: string
  certification_ids?: number[]
}

export function getBorrowerDisplayName(
  borrower: Pick<BorrowerIdentityRecord, 'display_name' | 'first_name' | 'last_name' | 'username'>,
): string {
  return borrower.display_name?.trim()
    || [borrower.first_name, borrower.last_name].filter(Boolean).join(' ').trim()
    || borrower.username
}

export interface AnnualBorrowerImportResult {
  year: number
  created_count: number
  existing_count: number
  authorized_count: number
  deauthorized_count: number
  newly_enrolled_borrowers: AnnualBorrowerEnrolledRecord[]
  deauthorized_borrowers: AnnualBorrowerRecordSummary[]
  borrowers_with_outstanding_loans: AnnualBorrowerOutstandingLoanRecord[]
}

export interface AnnualBorrowerRecordSummary {
  unb_id: string
  display_name: string
}

export interface AnnualBorrowerEnrolledRecord extends AnnualBorrowerRecordSummary {
  record_created: boolean
}

export interface AnnualBorrowerOutstandingLoanRecord extends AnnualBorrowerRecordSummary {
  active_loans_count: number
}

export function getAnnualBorrowerEnrollmentLabel(
  borrower: AnnualBorrowerEnrolledRecord,
): string {
  return borrower.record_created
    ? 'New borrower record'
    : 'Existing borrower newly authorized'
}

export interface AnnualBorrowerImportRowError {
  line: number
  errors: string[]
}

export interface AnnualBorrowerImportErrors {
  file?: string[]
  rows?: AnnualBorrowerImportRowError[]
}

export interface PaginatedBorrowers {
  count: number
  next: string | null
  previous: string | null
  results: BorrowerRecord[]
}

export class BorrowerRequestError extends Error {
  readonly status: number
  readonly fieldErrors?: Record<string, string | string[]>

  constructor(status: number, fieldErrors?: Record<string, string | string[]>) {
    super(`Borrower request failed (${status})`)
    this.name = 'BorrowerRequestError'
    this.status = status
    this.fieldErrors = fieldErrors
  }
}

export class AnnualBorrowerImportRequestError extends Error {
  readonly status: number
  readonly errors: AnnualBorrowerImportErrors

  constructor(status: number, errors: AnnualBorrowerImportErrors) {
    super(`Annual borrower import failed (${status})`)
    this.name = 'AnnualBorrowerImportRequestError'
    this.status = status
    this.errors = errors
  }
}

export function describeBorrowerError(error: unknown): string {
  if (error instanceof BorrowerRequestError) {
    if (error.status === 403) {
      return 'Your account does not have permission to view borrowers, or your session has expired.'
    }
    return `Could not load borrowers (error ${error.status}).`
  }
  return 'Could not reach the server to load borrowers.'
}

export function describeBorrowerDetailsError(error: unknown): string {
  if (error instanceof BorrowerRequestError) {
    if (error.status === 403) {
      return 'Your account does not have permission to view borrower details, or your session has expired.'
    }
    if (error.status === 404) {
      return 'This borrower is no longer available.'
    }
    return `Could not load borrower details (error ${error.status}).`
  }
  return 'Could not reach the server to load borrower details.'
}

export async function fetchBorrowers(
  page = 1,
  search = '',
  signal?: AbortSignal,
  filters?: BorrowerFilters,
): Promise<PaginatedBorrowers> {
  const params = new URLSearchParams({ page: page.toString() })

  if (search.trim()) {
    params.set('search', search.trim())
  }

  if (filters?.eligibility_status) {
    params.set('eligibility_status', filters.eligibility_status)
  }

  if (filters?.standing) {
    params.set('standing', filters.standing)
  }

  if (filters?.active_loans) {
    params.set('active_loans', filters.active_loans)
  }

  const response = await sessionFetch(`${apiBaseUrl}/borrowers/?${params}`, {
    credentials: 'include',
    signal,
  })

  if (!response.ok) {
    throw new BorrowerRequestError(response.status)
  }

  return response.json() as Promise<PaginatedBorrowers>
}
export async function fetchBorrowerDetails(
  borrowerId: number,
  signal?: AbortSignal,
): Promise<BorrowerDetailsRecord> {
  const response = await sessionFetch(`${apiBaseUrl}/borrowers/${borrowerId}/`, {
    credentials: 'include',
    signal,
  })
  if (!response.ok) {
    throw new BorrowerRequestError(response.status)
  }
  return response.json() as Promise<BorrowerDetailsRecord>
}

export async function createBorrower(
  data: BorrowerCreateInput,
): Promise<BorrowerRecord> {
  const csrftoken =
    typeof document !== 'undefined'
      ? document.cookie
          .split('; ')
          .find((row) => row.startsWith('csrftoken='))
          ?.split('=')[1]
      : null

  const response = await sessionFetch(`${apiBaseUrl}/borrowers/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(csrftoken ? { 'X-CSRFToken': csrftoken } : {}),
    },
    credentials: 'include',
    body: JSON.stringify(data),
  })

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}))
    throw new BorrowerRequestError(response.status, errorData)
  }

  return response.json() as Promise<BorrowerRecord>
}

export async function updateBorrower(
  borrowerId: number,
  data: BorrowerUpdateInput,
): Promise<BorrowerDetailsRecord> {
  const csrftoken =
    typeof document !== 'undefined'
      ? document.cookie
          .split('; ')
          .find((row) => row.startsWith('csrftoken='))
          ?.split('=')[1]
      : null

  const response = await sessionFetch(`${apiBaseUrl}/borrowers/${borrowerId}/`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...(csrftoken ? { 'X-CSRFToken': csrftoken } : {}),
    },
    credentials: 'include',
    body: JSON.stringify(data),
  })

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}))
    throw new BorrowerRequestError(response.status, errorData)
  }

  return response.json() as Promise<BorrowerDetailsRecord>
}

export async function importAnnualBorrowerRoster(
  file: File,
): Promise<AnnualBorrowerImportResult> {
  const csrfToken =
    typeof document !== 'undefined'
      ? document.cookie
          .split('; ')
          .find((row) => row.startsWith('csrftoken='))
          ?.slice('csrftoken='.length)
      : undefined
  const body = new FormData()
  body.set('file', file)

  const response = await sessionFetch(`${apiBaseUrl}/borrowers/annual-import/`, {
    method: 'POST',
    headers: csrfToken ? { 'X-CSRFToken': decodeURIComponent(csrfToken) } : {},
    credentials: 'include',
    body,
  })

  if (!response.ok) {
    const errors = await response.json() as AnnualBorrowerImportErrors
    throw new AnnualBorrowerImportRequestError(response.status, errors)
  }
  return response.json() as Promise<AnnualBorrowerImportResult>
}
