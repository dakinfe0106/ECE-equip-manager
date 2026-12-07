// @vitest-environment jsdom

import { useState, useRef, type MouseEvent, type FormEvent } from 'react'
import type { CertificationOption } from '../../assets/api'
import type { BorrowerUpdateInput } from '../api'
import { BorrowerRequestError } from '../api'
import useModalAccessibility from '../hooks/useModalAccessibility'
import type { BorrowerDetailsLoadState, BorrowerDetailsViewModel } from '../types'
import BorrowerStandingBadge from './BorrowerStandingBadge'
import CertificationPicker from './CertificationPicker'

interface BorrowerDetailsModalProps {
  borrower: BorrowerDetailsViewModel
  onClose: () => void
  onViewBorrowingRecords?: (borrowerId: number) => void
  onManageDamageFlags: (borrowerId: number) => void
  detailsLoadState?: BorrowerDetailsLoadState
  onRetryDetails?: () => void
  restoreFocusOnUnmount?: boolean
  certificationOptions?: CertificationOption[]
  certificationOptionsError?: string
  onRetryCertificationOptions?: () => void
  onSave?: (updatedData: BorrowerUpdateInput) => Promise<void> | void
}

export default function BorrowerDetailsModal({
  borrower,
  onClose,
  onViewBorrowingRecords,
  onManageDamageFlags,
  detailsLoadState,
  onRetryDetails,
  restoreFocusOnUnmount = true,
  certificationOptions,
  certificationOptionsError,
  onRetryCertificationOptions,
  onSave,
}: BorrowerDetailsModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null)

  useModalAccessibility(dialogRef, onClose, restoreFocusOnUnmount)

  const initialBorrowerName = borrower.borrower_name
  const [borrowerName, setBorrowerName] = useState(initialBorrowerName)
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)

  const savedIds = (borrower.certifications ?? []).map((item) => item.certification_id)
  const [pickedIds, setPickedIds] = useState<number[] | null>(null)
  const certificationIds = pickedIds ?? savedIds
  const certificationsChanged = pickedIds !== null
    && (pickedIds.length !== savedIds.length
      || pickedIds.some((id) => !savedIds.includes(id)))

  const toggleCertification = (id: number) => {
    setSuccessMessage(null)
    setPickedIds(
      certificationIds.includes(id)
        ? certificationIds.filter((current) => current !== id)
        : [...certificationIds, id],
    )
  }


  const hasChanges = borrowerName.trim() !== initialBorrowerName || certificationsChanged

  const closeOnBackdropClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) onClose()
  }

  const handleSave = async (e: FormEvent) => {
    e.preventDefault()
    const trimmed = borrowerName.trim()
    if (!trimmed) {
      setSaveError('Enter a borrower name.')
      return
    }
    if (trimmed.length > 255) {
      setSaveError('Borrower name must be 255 characters or fewer.')
      return
    }

    setSaveError(null)
    setIsSaving(true)
    setSuccessMessage(null)

    try {
      if (onSave) {
        await onSave({
          display_name: trimmed,
          ...(certificationsChanged ? { certification_ids: certificationIds } : {}),
        })
        setPickedIds(null)
      }
      setSuccessMessage('Borrower updated successfully.')
    } catch (err: unknown) {
      if (err instanceof BorrowerRequestError) {
        const messages = Object.values(err.fieldErrors ?? {})
          .flatMap((value) => Array.isArray(value) ? value : [value])
          .join(' ')
        setSaveError(messages || `Could not save borrower (error ${err.status}).`)
      } else if (err instanceof Error && err.message) {
        setSaveError(err.message)
      } else {
        setSaveError('Could not save borrower changes.')
      }
    } finally {
      setIsSaving(false)
    }
  }

  const detailsErrorMessage =
    detailsLoadState && 'message' in detailsLoadState ? detailsLoadState.message : ''

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgb(9_18_32_/_48%)] p-5"
      onMouseDown={closeOnBackdropClick}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="borrower-details-title"
        tabIndex={-1}
        className="flex max-h-[min(780px,calc(100dvh-40px))] w-[min(650px,calc(100vw-40px))] flex-col overflow-hidden rounded-[13px] border border-line bg-white shadow-[0_24px_70px_rgb(10_20_35_/_25%)]"
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-[#e8ebf0] px-[22px] py-5">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-[7px]">
              <p className="m-0 text-[11px] font-[750] uppercase tracking-[0.11em] text-primary">
                Borrower details · UNB ID {borrower.unb_id}
              </p>
              {borrower.is_manual_enrollment && (
                <span className="inline-flex items-center rounded-full bg-[#eef2f7] px-2.5 py-0.5 text-[11px] font-[650] text-[#637083]">
                  Manually added
                </span>
              )}
            </div>
            <h2
              id="borrower-details-title"
              className="m-0 text-[14px] font-[650] tracking-[-0.01em] text-[#202a38]"
            >
              {borrowerName.trim() || borrower.borrower_name}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close borrower details"
            onClick={onClose}
            className="grid place-items-center rounded-lg border-0 bg-transparent p-[7px] text-[#637083] hover:bg-[#eef2f7] focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-[3px]"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </header>

        <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="min-h-0 flex-1 overflow-y-auto px-[22px] py-[21px]">
            {successMessage && (
              <div
                role="status"
                aria-live="polite"
                className="mb-4 rounded-lg border border-success/20 bg-success-soft px-4 py-3 text-[11px] text-success"
              >
                <p className="font-bold">Borrower updated</p>
                <p className="m-0 mt-0.5">Your changes have been saved successfully.</p>
              </div>
            )}
            {detailsLoadState?.status === 'loading' && (
              <p role="status" className="mb-4 rounded-lg border border-primary/20 bg-primary-soft px-3 py-2 text-[11px] text-primary">
                Loading borrower details…
              </p>
            )}
            {isSaving && (
              <p role="status" className="mb-4 rounded-lg border border-primary/20 bg-primary-soft px-3 py-2 text-[11px] text-primary">
                Saving borrower changes…
              </p>
            )}
            {(detailsLoadState?.status === 'error' || saveError) && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger/20 bg-danger-soft px-3 py-2">
                <p role="alert" className="m-0 text-[11px] text-danger">
                  {saveError || `Unable to load borrower details. ${detailsErrorMessage}`}
                </p>
                {detailsLoadState?.status === 'error' && onRetryDetails && (
                  <button
                    type="button"
                    onClick={onRetryDetails}
                    className="rounded-md border border-danger/20 bg-white px-3 py-1.5 text-[11px] font-semibold text-danger focus-visible:outline-2 focus-visible:outline-danger focus-visible:outline-offset-2"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}
            <dl className="grid grid-cols-1 gap-x-[15px] gap-y-[15px] sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="mb-[6px] text-[10px] font-[650] text-body">UNB ID · Read only</dt>
                <dd className="m-0 rounded-lg border border-input bg-page px-[11px] py-[10px] font-mono text-[12px] text-muted">
                  {borrower.unb_id}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="mb-[6px] text-[10px] font-[650] text-body">Standing · System calculated</dt>
                <dd className="m-0">
                  <BorrowerStandingBadge standing={borrower.standing} />
                </dd>
              </div>

              <div className="min-w-0">
                <label htmlFor="borrower-display-name" className="mb-[6px] block text-[10px] font-[650] text-body">
                  Borrower Name *
                </label>
                <input
                  id="borrower-display-name"
                  type="text"
                  value={borrowerName}
                  onChange={(e) => setBorrowerName(e.target.value)}
                  maxLength={255}
                  required
                  className="w-full rounded-lg border border-input bg-white px-[11px] py-[10px] text-[12px] text-body outline-none focus:border-primary focus:shadow-[0_0_0_3px_var(--color-primary-soft)]"
                />
              </div>

              <div className="min-w-0 sm:col-span-2">
                <dt id="borrower-certifications-label" className="mb-[6px] text-[10px] font-[650] text-body">
                  Certifications
                </dt>
                <dd className="m-0">
                  {borrower.certifications === undefined ? (
                    <p className="m-0 rounded-lg border border-input bg-page px-[11px] py-[10px] text-[11px] text-muted">
                      Certification information unavailable.
                    </p>
                  ) : (
                    <CertificationPicker
                      labelId="borrower-certifications-label"
                      options={certificationOptions}
                      error={certificationOptionsError}
                      selectedIds={certificationIds}
                      onToggle={toggleCertification}
                      onRetry={onRetryCertificationOptions}
                      disabled={isSaving}
                      fallback={(
                        <p className="m-0 rounded-lg border border-input bg-page px-[11px] py-[10px] text-[11px] text-body">
                          {borrower.certifications.length === 0
                            ? 'No certifications recorded.'
                            : borrower.certifications.map((item) => item.name).join(', ')}
                        </p>
                      )}
                    />
                  )}
                </dd>
              </div>

              <div className="min-w-0">
                <dt className="mb-[6px] text-[10px] font-[650] text-body">Eligibility Status · Provisional</dt>
                <dd className="m-0">
                  {borrower.eligibility_status ? (
                    <BorrowerStandingBadge eligibilityStatus={borrower.eligibility_status} />
                  ) : (
                    <span className="text-[11px] text-muted">Eligibility status unavailable.</span>
                  )}
                  <p className="mt-1 mb-0 text-[10px] text-muted">
                    Eligibility covers authorization, overdue loans, and reviewed
                    damage. Required certifications are checked at checkout for
                    the selected equipment type.
                  </p>
                </dd>
              </div>

              <div className="min-w-0">
                <dt className="mb-[6px] text-[10px] font-[650] text-body">Active loans · Read only</dt>
                <dd className="m-0">
                  {borrower.active_loans_count === undefined ? (
                    <span className="text-[11px] text-muted">Active loan count unavailable.</span>
                  ) : (
                    <span className="text-[12px] text-body">{borrower.active_loans_count}</span>
                  )}
                </dd>
              </div>

              <div className="min-w-0">
                <dt className="mb-[6px] text-[10px] font-[650] text-body">
                  Unresolved reviewed damage incidents · System calculated
                </dt>
                <dd className="m-0">
                  {borrower.unresolved_damage_flag_count === undefined ? (
                    <p className="m-0 rounded-lg border border-input bg-page px-[11px] py-[10px] text-[11px] text-muted">
                      Damage incident count unavailable.
                    </p>
                  ) : (
                    <div className="rounded-lg border border-input bg-page px-[11px] py-[10px] text-[11px] text-body">
                      <p className="m-0">
                        {borrower.unresolved_damage_flag_count}
                        {' '}
                        {borrower.unresolved_damage_flag_count === 1 ? 'unresolved incident' : 'unresolved incidents'}
                      </p>
                    </div>
                  )}
                </dd>
              </div>
            </dl>

            <button
              type="button"
              disabled={!onViewBorrowingRecords}
              aria-describedby={!onViewBorrowingRecords ? 'borrowing-records-unavailable' : undefined}
              onClick={() => onViewBorrowingRecords?.(borrower.borrower_id)}
              className="mt-5 flex w-full items-center justify-between gap-3 rounded-lg border border-primary/25 bg-primary-soft p-[13px] text-left text-[10px] font-[650] text-primary hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-[3px] disabled:cursor-not-allowed disabled:opacity-55"
            >
              View Borrowing Records
              <span aria-hidden="true">›</span>
            </button>
            {!onViewBorrowingRecords && (
              <p id="borrowing-records-unavailable" className="mt-2 text-[10px] text-muted">
                Borrowing record navigation is unavailable.
              </p>
            )}
          </div>

          <footer className="flex min-h-[70px] shrink-0 items-center gap-[9px] border-t border-[#e8ebf0] bg-[#fafbfc] px-[22px] py-[15px] max-[520px]:flex-wrap">
            <button
              type="button"
              onClick={() => onManageDamageFlags(borrower.borrower_id)}
              className="inline-flex min-h-[38px] items-center justify-center gap-[7px] whitespace-nowrap rounded-lg border border-input bg-white px-[15px] text-[12px] font-[650] text-body focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-[3px] max-[520px]:flex-1"
            >
              Manage Damage Flags
            </button>
            <span className="flex-1 max-[520px]:hidden" />
            <button
              type="submit"
              disabled={isSaving || !hasChanges}
              className="inline-flex min-h-[38px] items-center justify-center gap-[7px] whitespace-nowrap rounded-lg border border-primary bg-primary px-[15px] text-[12px] font-[650] text-white shadow-[0_4px_10px_rgb(47_111_237_/_22%)] hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-primary disabled:opacity-50 disabled:cursor-not-allowed max-[520px]:flex-1"
            >
              {isSaving ? 'Saving…' : 'Save Changes'}
            </button>
          </footer>
        </form>
      </section>
    </div>
  )
}
