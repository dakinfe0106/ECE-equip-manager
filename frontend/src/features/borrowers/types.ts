import type { CertificationOption } from '../assets/api'

export type BorrowerStanding = 'Good' | 'Overdue' | 'Damage flag'
export type BorrowerListStanding =
  | 'good_standing'
  | 'first_warning'
  | 'final_warning'
  | 'restricted'
  | 'overdue'
  | 'not_available'
export type BorrowerEligibilityStatus = 'eligible' | 'ineligible' | 'unavailable'
export type BorrowerActiveLoansFilter = '' | 'has_loans' | 'no_loans'

export interface BorrowerFilters {
  eligibility_status: BorrowerEligibilityStatus | ''
  standing: BorrowerListStanding | ''
  active_loans: BorrowerActiveLoansFilter
}

export const EMPTY_BORROWER_FILTERS: BorrowerFilters = {
  eligibility_status: '',
  standing: '',
  active_loans: '',
}
export type DamageWarningLevel = 'no_warning' | 'first_warning' | 'final_warning' | 'ineligible'

export interface BorrowerIdentity {
  borrower_id: number
  borrower_name: string
  standing?: BorrowerStanding | BorrowerListStanding
  unresolved_damage_flag_count?: number
  damage_warning_level?: DamageWarningLevel
  damage_eligible?: boolean
}

export interface BorrowerDetailsViewModel {
  borrower_id: number
  borrower_name: string
  unb_id: string
  eligibility_status?: BorrowerEligibilityStatus
  standing?: BorrowerListStanding
  active_loans_count?: number
  certifications?: CertificationOption[]
  negligent_damage_flag?: boolean
  unresolved_damage_flag_count?: number
  damage_warning_level?: DamageWarningLevel
  damage_eligible?: boolean
  is_manual_enrollment?: boolean
}

export type BorrowerDetailsLoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'loaded' }

export type DamageFlagStatus = 'unresolved' | 'resolved'

export interface DamageFlag {
  id: string
  borrower_id: number
  borrower_name: string
  equipment_id?: number | null
  equipment_name?: string
  incident_date: string
  reason: string
  notes?: string
  status: DamageFlagStatus
  created_at: string
  resolved_at?: string | null
  resolved_by?: string | null
  resolved_by_display_name?: string | null
  reviewed?: boolean
  reviewed_by?: string
  reviewed_at?: string
  updated_at?: string
  resolution_reason?: string
}

export interface DamageFlagSummary {
  unresolved_count: number
  warning_level: DamageWarningLevel
  damage_eligible: boolean
}

export interface DamageFlagCollection {
  count: number
  results: DamageFlag[]
  summary: DamageFlagSummary
}

export interface DamageFlagMutationResult {
  damage_flag: DamageFlag
  summary: DamageFlagSummary
}

export interface DamageFlagCreateInput {
  borrower_id: number
  borrower_name: string
  equipment_id: number
  equipment_name?: string
  incident_date: string
  reason: string
  notes?: string
  reviewed: boolean
}

export interface DamageFlagUpdateInput {
  equipment_id: number
  equipment_name?: string
  incident_date: string
  reason: string
  notes?: string
}

export interface DamageFlagEquipmentOption {
  id: number
  name: string
}

export type DamageFlagLoadState =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'error'; message: string }
  | { status: 'loaded'; flags: DamageFlag[]; summary: DamageFlagSummary }
