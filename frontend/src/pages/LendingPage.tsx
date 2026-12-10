
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import PageIntro from '../components/ui/PageIntro'
import Panel from '../components/ui/Panel'
import LoanDetailsModal from '../features/lending/components/LoanDetailsModal'
import LoanFilters from '../features/lending/components/LoanFilters'
import LoanSearch from '../features/lending/components/LoanSearch'
import LoanTable from '../features/lending/components/LoanTable'
import useLoans from '../features/lending/hooks/useLoans'
import CheckoutModal from '../features/lending/components/CheckoutModal'
import ReturnLoanModal from '../features/lending/components/ReturnLoanModal'
import MaintenanceRecordDialog from '../features/maintenance/components/MaintenanceRecordDialog'
import { fetchAssetMaintenanceHistory } from '../features/maintenance/api'
import ExtendLoanModal from '../features/lending/components/ExtendLoanModal'
import {
  defaultLoanFilters,
  type LoanFilters as LoanFiltersType,
  type LoanRecord,
} from '../features/lending/types'

interface PreselectedMaintenanceAsset {
  asset_id: number
  asset_identifier: string
  name: string
}

export default function LendingPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const initialSearch = searchParams.get('search') ?? ''
  const borrowerUnbId = searchParams.get('borrower_unb_id') ?? ''
  const assetId = searchParams.get('asset_id') ?? ''
  const [showCheckoutModal, setShowCheckoutModal] = useState(
    () => searchParams.get('checkout') === '1',
  )
  const [checkoutAssetId, setCheckoutAssetId] = useState(
    () => searchParams.get('checkout') === '1' ? assetId : '',
  )
  const [showExtendLoanModal, setShowExtendLoanModal] = useState(false)
  const [extensionSuccessMessage, setExtensionSuccessMessage] = useState('')
  const [showReturnLoanModal, setShowReturnLoanModal] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const [checkoutSuccessMessage, setCheckoutSuccessMessage] = useState('')
  const [returnSuccessMessage, setReturnSuccessMessage] = useState('')
  const [maintenanceSuccessMessage, setMaintenanceSuccessMessage] = useState('')
  const [maintenanceAsset, setMaintenanceAsset] =
    useState<PreselectedMaintenanceAsset | null>(null)
  const [search, setSearch] = useState(initialSearch)
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch)
  const rawStatus = searchParams.get('status')
  const loanState = rawStatus === 'on_loan' || rawStatus === 'overdue' || rawStatus === 'returned'
    ? rawStatus
    : 'all'
  const [otherFilters, setOtherFilters] = useState<Omit<LoanFiltersType, 'loanState'>>(defaultLoanFilters)
  const filters = useMemo<LoanFiltersType>(() => ({ ...otherFilters, loanState }), [otherFilters, loanState])
  const [showFilters, setShowFilters] = useState(false)
  const [selectedLoan, setSelectedLoan] = useState<LoanRecord | null>(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [previousUrlFilters, setPreviousUrlFilters] = useState({ loanState, borrowerUnbId })
  if (previousUrlFilters.loanState !== loanState || previousUrlFilters.borrowerUnbId !== borrowerUnbId) {
    setPreviousUrlFilters({ loanState, borrowerUnbId })
    setCurrentPage(1)
  }
  const pageSize = 10

  const applyFilters = ({ loanState: nextStatus, ...nextFilters }: LoanFiltersType) => {
    setOtherFilters(nextFilters)
    setCurrentPage(1)
    const next = new URLSearchParams(searchParams)
    if (nextStatus === 'all') next.delete('status')
    else next.set('status', nextStatus)
    if (next.toString() !== searchParams.toString()) setSearchParams(next)
  }

  // Wait until typing stops before requesting new results.
  useEffect(() => {
    const timeout = setTimeout(() => {
      setDebouncedSearch(search)
    }, 300)

    return () => clearTimeout(timeout)
  }, [search])

  const { loans, isLoading, errorMessage } = useLoans(
    filters,
    debouncedSearch,
    refreshKey,
    borrowerUnbId,
    true,
    assetId,
  )

  // Count only filters that differ from their default values.
  const activeFilterCount = (
    Object.keys(defaultLoanFilters) as Array<keyof LoanFiltersType>
  ).filter((key) => filters[key] !== defaultLoanFilters[key]).length

  const hasLoans = loans.length > 0
  const clearBorrowerFilter = () => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('borrower_unb_id')
      return next
    }, { replace: true })
  }

  const clearAssetFilter = () => {
    setCurrentPage(1)
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('asset_id')
      return next
    }, { replace: true })
  }

  const closeCheckoutModal = () => {
    setShowCheckoutModal(false)
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('checkout')
      return next
    }, { replace: true })
  }

  const totalPages = Math.max(1, Math.ceil(loans.length / pageSize))

  const safeCurrentPage = Math.min(currentPage, totalPages)

  const paginatedLoans = loans.slice(
    (safeCurrentPage - 1) * pageSize,
    safeCurrentPage * pageSize,
  )

  return (
    <section
      className="mx-auto w-full max-w-[1500px] px-[34px] pb-[50px] pt-[34px]"
      aria-labelledby="page-title"
    >
      <PageIntro
        title="Lending"
        description="Manage checkouts, returns, and complete lending history."
        actions={
          <button
            type="button"
            onClick={() => {
              setCheckoutAssetId('')
              setShowCheckoutModal(true)
            }}
            className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-primary bg-primary px-[15px] text-[11px] font-semibold text-white hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2"
          >
            + New Loan
          </button>
        }
      />

      {checkoutSuccessMessage && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-success/20 bg-success-soft px-4 py-3 text-[11px] text-success"
        >
          <span>{checkoutSuccessMessage}</span>
          <button
            type="button"
            aria-label="Dismiss checkout confirmation"
            onClick={() => setCheckoutSuccessMessage('')}
            className="rounded px-2 py-1 font-semibold hover:bg-white/50"
          >
            ×
          </button>
        </div>
      )}

      {returnSuccessMessage && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-success/20 bg-success-soft px-4 py-3 text-[11px] text-success"
        >
          <span>{returnSuccessMessage}</span>
          <button
            type="button"
            aria-label="Dismiss return confirmation"
            onClick={() => setReturnSuccessMessage('')}
            className="rounded px-2 py-1 font-semibold hover:bg-white/50"
          >
            ×
          </button>
        </div>
      )}

      {maintenanceSuccessMessage && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-success/20 bg-success-soft px-4 py-3 text-[11px] text-success"
        >
          <span>{maintenanceSuccessMessage}</span>
          <button
            type="button"
            aria-label="Dismiss maintenance confirmation"
            onClick={() => setMaintenanceSuccessMessage('')}
            className="rounded px-2 py-1 font-semibold hover:bg-white/50"
          >
            ×
          </button>
        </div>
      )}

      {extensionSuccessMessage && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-success/20 bg-success-soft px-4 py-3 text-[11px] text-success"
        >
          <span>{extensionSuccessMessage}</span>
          <button
            type="button"
            aria-label="Dismiss extension confirmation"
            onClick={() => setExtensionSuccessMessage('')}
            className="rounded px-2 py-1 font-semibold hover:bg-white/50"
          >
            ×
          </button>
        </div>
      )}

      <Panel>
        <div className="flex min-h-[66px] items-center justify-between gap-[18px] border-b border-divider px-[17px] py-[14px] max-[520px]:flex-col max-[520px]:items-stretch max-[520px]:gap-[10px]">
          <LoanSearch
            value={search}
            onChange={(value) => {
              setSearch(value)
              setCurrentPage(1)
            }}
          />
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowFilters((current) => !current)}
              className="flex min-h-9 items-center gap-[7px] rounded-lg border border-input bg-white px-[10px] text-[10px] font-[650] text-body"
            >
              <svg
                className="h-[15px] w-[15px] fill-none stroke-current stroke-[1.8] [stroke-linecap:round] [stroke-linejoin:round]"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path d="M4 5h16l-6 7v5l-4 2v-7z" />
              </svg>

              Filters

              {activeFilterCount > 0 && (
                <span className="rounded-full bg-neutral-soft px-[5px] py-[2px] text-[8px] text-muted">
                  {activeFilterCount}
                </span>
              )}
            </button>

            {showFilters && (
              <LoanFilters
                filters={filters}
                key={loanState}
                onApply={applyFilters}
                onClose={() => setShowFilters(false)}
              />
            )}
          </div>
        </div>

        {borrowerUnbId && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-divider bg-primary-soft px-[17px] py-2 text-[11px] text-primary"
          >
            <span>
              Showing borrowing records for borrower UNB ID{' '}
              <strong>{borrowerUnbId}</strong>.
            </span>
            <button
              type="button"
              onClick={clearBorrowerFilter}
              className="rounded px-2 py-1 font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2"
            >
              Clear borrower filter
            </button>
          </div>
        )}

        {assetId && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-divider bg-primary-soft px-[17px] py-2 text-[11px] text-primary"
          >
            <span>
              Showing lending history for asset ID <strong>{assetId}</strong>.
            </span>
            <button
              type="button"
              onClick={clearAssetFilter}
              className="rounded px-2 py-1 font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2"
            >
              Clear asset filter
            </button>
          </div>
        )}

        {isLoading && (
          <div
            role="status"
            aria-live="polite"
            className="py-3 text-center text-[12px] text-muted"
          >
            {hasLoans
              ? 'Updating lending records...'
              : 'Loading lending records...'}
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="m-4 rounded-[8px] border border-danger/20 bg-danger-soft px-4 py-3 text-[12px] text-danger"
          >
            <strong className="block">
              Unable to load lending records
            </strong>
            <span>{errorMessage}</span>

            <button
              type="button"
              onClick={() => setRefreshKey((current) => current + 1)}
              className="mt-3 rounded-lg border border-danger/30 bg-white px-3 py-2 text-[11px] font-semibold text-danger hover:bg-danger-soft"
            >
              Retry
            </button>
          </div>
        )}

        {(hasLoans || (!isLoading && !errorMessage)) && (
          <LoanTable
            loans={paginatedLoans}
            onSelectLoan={setSelectedLoan}
          />
        )}

        {!isLoading && !errorMessage && totalPages > 1 && (
          <div className="flex items-center justify-between gap-3 border-t border-divider px-4 py-3">
            <span className="text-[11px] text-muted">
              Page {safeCurrentPage} of {totalPages}
            </span>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCurrentPage(safeCurrentPage - 1)}
                disabled={safeCurrentPage === 1}
                className="rounded-lg border border-input px-3 py-2 text-[11px] font-semibold text-body disabled:cursor-not-allowed disabled:opacity-40"
              >
                Previous
              </button>

              <button
                type="button"
                onClick={() => setCurrentPage(safeCurrentPage + 1)}
                disabled={safeCurrentPage === totalPages}
                className="rounded-lg border border-input px-3 py-2 text-[11px] font-semibold text-body disabled:cursor-not-allowed disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </Panel>

      <LoanDetailsModal
        loan={selectedLoan}
        onClose={() => setSelectedLoan(null)}
        onExtendLoan={() => setShowExtendLoanModal(true)}
        onProcessReturn={() => setShowReturnLoanModal(true)}

        onCreateMaintenance={async (loan) => {
          try {
            const records = await fetchAssetMaintenanceHistory(loan.asset_id)

            const hasActiveMaintenance = records.some(
              (record) => record.status === 'In Progress',
            )

            if (hasActiveMaintenance) {
              window.alert('This equipment already has an active maintenance record.')
              return
            }

            setMaintenanceAsset({
              asset_id: loan.asset_id,
              asset_identifier: loan.asset_identifier,
              name: loan.equipment_name,
            })
            setSelectedLoan(null)
          } catch {
            window.alert('Could not check maintenance records. Please try again.')
          }
        }}
      />

      {showExtendLoanModal && selectedLoan && (
        <ExtendLoanModal
          loan={selectedLoan}
          onClose={() => setShowExtendLoanModal(false)}
          onSuccess={(updatedLoan) => {
            setSelectedLoan(updatedLoan)
            setShowExtendLoanModal(false)
            setExtensionSuccessMessage(
              `The loan for ${updatedLoan.equipment_name} has been extended successfully.`,
            )
            setRefreshKey((current) => current + 1)
          }}
        />
      )}

      {showReturnLoanModal && selectedLoan && (
        <ReturnLoanModal
          loan={selectedLoan}
          onClose={() => setShowReturnLoanModal(false)}
          onSuccess={(result) => {
            const returnedLoan = result.loan

            setShowReturnLoanModal(false)
            setSelectedLoan(null)
            setRefreshKey((current) => current + 1)

            if (result.maintenance_required) {
              setReturnSuccessMessage(
                `${returnedLoan.equipment_name} was returned as damaged and marked Under Maintenance.`,
              )

              setMaintenanceAsset({
                asset_id: returnedLoan.asset_id,
                asset_identifier: returnedLoan.asset_identifier,
                name: returnedLoan.equipment_name,
              })
            } else {
              setReturnSuccessMessage(
                `${returnedLoan.equipment_name} was returned successfully. The equipment is now available.`,
              )
            }
          }}
        />
      )}

      {maintenanceAsset && (
        <MaintenanceRecordDialog
          mode="create"
          preselectedAsset={maintenanceAsset}
          onClose={() => setMaintenanceAsset(null)}
          onCreated={() => {
            const equipmentName = maintenanceAsset.name

            setMaintenanceAsset(null)
            setMaintenanceSuccessMessage(
              `A maintenance record for ${equipmentName} was created successfully.`,
            )
            setRefreshKey((current) => current + 1)
          }}
        />
      )}

      {showCheckoutModal && (
        <CheckoutModal
          initialAssetId={checkoutAssetId}
          onClose={closeCheckoutModal}
          onSuccess={(loan) => {
            closeCheckoutModal()
            setCheckoutSuccessMessage(
              `${loan.equipment_name} was checked out to ${loan.borrower_name}.`,
            )
            setRefreshKey((current) => current + 1)
          }}
        />
      )}
    </section>
  )
}
