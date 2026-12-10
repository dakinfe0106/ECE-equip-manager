import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import Panel from '../components/ui/Panel'
import BorrowerDetailsWorkflow from '../features/borrowers/components/BorrowerDetailsWorkflow'
import BorrowerPagination from '../features/borrowers/components/BorrowerPagination'
import BorrowerSearchToolbar from '../features/borrowers/components/BorrowerSearchToolbar'
import BorrowerTable from '../features/borrowers/components/BorrowerTable'
import AddBorrowerModal from '../features/borrowers/components/AddBorrowerModal'
import { fetchAllAssets, fetchCertifications, type CertificationOption } from '../features/assets/api'
import {
  createBorrower,
  describeBorrowerDetailsError,
  fetchBorrowerDetails,
  getBorrowerDisplayName,
  updateBorrower,
  type BorrowerCreateInput,
  type BorrowerDetailsRecord,
  type BorrowerRecord,
  type BorrowerUpdateInput,
} from '../features/borrowers/api'
import {
  createDamageFlag,
  fetchDamageFlags,
  resolveDamageFlag,
  updateDamageFlag,
} from '../features/borrowers/damageFlagsApi'
import useBorrowers from '../features/borrowers/hooks/useBorrowers'
import {
  EMPTY_BORROWER_FILTERS,
  type BorrowerFilters,
  type BorrowerDetailsLoadState,
  type BorrowerDetailsViewModel,
  type DamageFlagEquipmentOption,
  type DamageFlagUpdateInput,
} from '../features/borrowers/types'

export default function BorrowersPage() {
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [filters, setFilters] = useState<BorrowerFilters>(
    EMPTY_BORROWER_FILTERS,
  )
  const [appliedFilters, setAppliedFilters] = useState<BorrowerFilters>(
    EMPTY_BORROWER_FILTERS,
  )
  const [currentPage, setCurrentPage] = useState(1)
  const [selectedBorrower, setSelectedBorrower] = useState<BorrowerRecord | null>(null)
  const [isAddModalOpen, setIsAddModalOpen] = useState(false)
  const [borrowerDetailsRecord, setBorrowerDetailsRecord] = useState<BorrowerDetailsRecord | null>(null)
  const [detailsResult, setDetailsResult] = useState<{
    borrowerId: number
    attempt: number
    state: BorrowerDetailsLoadState
  }>()
  const [detailsRetry, setDetailsRetry] = useState(0)
  const [equipmentRetry, setEquipmentRetry] = useState(0)
  const [equipmentResult, setEquipmentResult] = useState<{
    borrowerId: number
    options?: DamageFlagEquipmentOption[]
    error: string
  }>()
  const {
    borrowers: initialBorrowers,
    errorMessage,
    isLoading,
    pageCount,
    pageSize,
    totalCount,
    refresh: refreshBorrowers,
  } = useBorrowers(currentPage, appliedSearch, appliedFilters)

  const [certificationsResult, setCertificationsResult] = useState<{
    options?: CertificationOption[]
    error: string
  }>()
  const [certificationsRetry, setCertificationsRetry] = useState(0)

  useEffect(() => {
    if (!selectedBorrower) return

    const controller = new AbortController()
    const selectedBorrowerId = selectedBorrower.borrower_id

    fetchBorrowerDetails(selectedBorrowerId, controller.signal).then(
      (record) => {
        if (record.borrower_id !== selectedBorrowerId) {
          throw new Error('The borrower details response did not match the selected borrower.')
        }
        if (!controller.signal.aborted) {
          setBorrowerDetailsRecord(record)
          setDetailsResult({
            borrowerId: selectedBorrowerId,
            attempt: detailsRetry,
            state: { status: 'loaded' },
          })
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setDetailsResult({
            borrowerId: selectedBorrowerId,
            attempt: detailsRetry,
            state: { status: 'error', message: describeBorrowerDetailsError(error) },
          })
        }
      },
    ).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setDetailsResult({
          borrowerId: selectedBorrowerId,
          attempt: detailsRetry,
          state: { status: 'error', message: describeBorrowerDetailsError(error) },
        })
      }
    })

    return () => controller.abort()
  }, [selectedBorrower, detailsRetry])

  useEffect(() => {
    if (!selectedBorrower) return undefined

    let active = true
    const borrowerId = selectedBorrower.borrower_id
    fetchAllAssets().then(
      (assets) => {
        if (active) {
          setEquipmentResult({
            borrowerId,
            options: assets.map((asset) => ({
              id: asset.asset_id,
              name: `${asset.name} (${asset.asset_identifier})`,
            })),
            error: '',
          })
        }
      },
      (error: unknown) => {
        if (active) {
          setEquipmentResult({
            borrowerId,
            error: error instanceof Error ? error.message : 'Could not load equipment options.',
          })
        }
      },
    )

    return () => {
      active = false
    }
  }, [selectedBorrower, equipmentRetry])

  useEffect(() => {
    if (!selectedBorrower && !isAddModalOpen) return undefined

    let active = true
    fetchCertifications().then(
      (options) => {
        if (active) setCertificationsResult({ options, error: '' })
      },
      (error: unknown) => {
        if (active) {
          setCertificationsResult({
            error: error instanceof Error ? error.message : 'Could not load certifications.',
          })
        }
      },
    )

    return () => {
      active = false
    }
  }, [selectedBorrower, isAddModalOpen, certificationsRetry])

  const currentEquipmentResult = selectedBorrower
    && equipmentResult?.borrowerId === selectedBorrower.borrower_id
    ? equipmentResult
    : undefined
  const equipmentOptions = currentEquipmentResult?.options
  const equipmentOptionsError = currentEquipmentResult?.error ?? ''

  const currentDetailsRecord = borrowerDetailsRecord?.borrower_id === selectedBorrower?.borrower_id
    ? borrowerDetailsRecord
    : undefined
  const currentDetailsLoadState = detailsResult
    && selectedBorrower
    && detailsResult.borrowerId === selectedBorrower.borrower_id
    && detailsResult.attempt === detailsRetry
    ? detailsResult.state
    : { status: 'loading' as const }

  const searchBorrowers = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setCurrentPage(1)
    setAppliedSearch(search.trim())
    setAppliedFilters(filters)
  }

  const applyBorrowerFilters = (nextFilters: BorrowerFilters) => {
    setFilters(nextFilters)
    setAppliedSearch(search.trim())
    setAppliedFilters(nextFilters)
    setCurrentPage(1)
  }

  const resetBorrowerFilters = () => {
    setFilters(EMPTY_BORROWER_FILTERS)
    setAppliedFilters(EMPTY_BORROWER_FILTERS)
    setCurrentPage(1)
  }

  const borrowerDetails: BorrowerDetailsViewModel | null = selectedBorrower
    ? {
      borrower_id: currentDetailsRecord?.borrower_id ?? selectedBorrower.borrower_id,
      eligibility_status:
        currentDetailsRecord?.eligibility_status ?? selectedBorrower.eligibility_status,
      standing: currentDetailsRecord?.standing ?? selectedBorrower.standing,
      active_loans_count:
        currentDetailsRecord?.active_loans_count ?? selectedBorrower.active_loans_count,
      borrower_name: getBorrowerDisplayName(
        currentDetailsRecord ?? selectedBorrower,
      ),
      unb_id: currentDetailsRecord?.unb_id ?? selectedBorrower.unb_id,
      negligent_damage_flag: currentDetailsRecord?.negligent_damage_flag,
      unresolved_damage_flag_count: currentDetailsRecord?.unresolved_damage_flag_count,
      damage_warning_level: currentDetailsRecord?.damage_warning_level,
      damage_eligible: currentDetailsRecord?.damage_eligible,
      is_manual_enrollment: currentDetailsRecord?.is_manual_enrollment,
      certifications: currentDetailsRecord?.certifications,
    }
    : null

  const handleCreateBorrower = async (data: BorrowerCreateInput) => {
    await createBorrower(data)
    setCurrentPage(1)
    refreshBorrowers()
  }

  const handleSaveBorrower = async (updatedData: BorrowerUpdateInput) => {
    if (!selectedBorrower) return
    const updatedRecord = await updateBorrower(selectedBorrower.borrower_id, updatedData)
    setBorrowerDetailsRecord(updatedRecord)
    setSelectedBorrower({
      ...selectedBorrower,
      display_name: updatedRecord.display_name,
    })
    refreshBorrowers()
  }

  const refreshBorrowerStatus = () => {
    refreshBorrowers()
    setDetailsRetry((retry) => retry + 1)
  }

  const viewBorrowingRecords = (borrowerId: number) => {
    if (!selectedBorrower || selectedBorrower.borrower_id !== borrowerId) return
    const query = new URLSearchParams({
      borrower_unb_id: selectedBorrower.unb_id,
    })
    navigate(`/loans?${query.toString()}`)
  }

  return (
    <>
      <section
        className="mx-auto flex h-full min-h-0 w-full max-w-[1500px] flex-col px-[34px] pt-[34px] pb-[50px] max-[760px]:px-4 max-[760px]:pt-6 max-[760px]:pb-10"
        aria-labelledby="page-title"
      >
        <div className="mb-[27px]">
          <h1
            id="page-title"
            className="m-0 text-[22px] font-[750] tracking-[-0.01em] text-heading mb-1"
          >
            Borrowers
          </h1>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-[18px] max-[760px]:items-start max-[520px]:block">
            <p className="m-0 text-[13px] text-muted">
              Find borrowers and review their records.
            </p>
            <button
              type="button"
              onClick={() => setIsAddModalOpen(true)}
              className="inline-flex min-h-[38px] items-center justify-center gap-[7px] whitespace-nowrap rounded-lg border border-primary bg-primary px-[15px] text-[12px] font-[650] text-white shadow-[0_4px_10px_rgb(47_111_237_/_22%)] hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-primary"
            >
              + Add Borrower
            </button>
          </div>
          <p className="mt-2 mb-0 text-[11px] text-muted">
            Borrower eligibility covers annual authorization, overdue loans, and
            reviewed damage. Required certifications are checked for each
            equipment type at checkout.
          </p>
        </div>

        <Panel className="flex min-h-0 flex-1 flex-col overflow-visible" label="Borrower search results">
          <BorrowerSearchToolbar
            isLoading={isLoading}
            onSearch={searchBorrowers}
            onSearchChange={setSearch}
            onApplyFilters={applyBorrowerFilters}
            onResetFilters={resetBorrowerFilters}
            search={search}
            filters={filters}
            appliedFilters={appliedFilters}
            onFiltersChange={setFilters}
          />

          {errorMessage && (
            <p
              className="mx-[17px] mt-[13px] mb-0 rounded-lg border border-danger/20 bg-danger-soft px-[11px] py-[9px] text-[11px] text-danger"
              role="alert"
            >
              <strong>Unable to load borrowers.</strong> {errorMessage}
            </p>
          )}
          {isLoading && (
            <p
              className="mx-[17px] mt-[13px] mb-0 rounded-lg border border-primary/20 bg-primary-soft px-[11px] py-[9px] text-[11px] text-primary"
              role="status"
            >
              Loading borrower records…
            </p>
          )}

          <BorrowerTable
            appliedSearch={appliedSearch}
            hasAppliedFilters={
              Boolean(appliedSearch)
              || Object.values(appliedFilters).some(Boolean)
            }
            borrowers={initialBorrowers}
            errorMessage={errorMessage}
            isLoading={isLoading}
            onViewDetails={(record) => {
              setBorrowerDetailsRecord(null)
              setSelectedBorrower(record)
            }}
          />
          <BorrowerPagination
            currentPage={currentPage}
            isLoading={isLoading}
            onPageChange={setCurrentPage}
            pageCount={pageCount}
            pageSize={pageSize}
            totalCount={totalCount}
          />
        </Panel>
      </section>

      {isAddModalOpen && (
        <AddBorrowerModal
          onClose={() => setIsAddModalOpen(false)}
          onSave={handleCreateBorrower}
          certificationOptions={certificationsResult?.options}
          certificationOptionsError={certificationsResult?.error}
          onRetryCertificationOptions={() => setCertificationsRetry((retry) => retry + 1)}
        />
      )}

      {borrowerDetails && (
        <BorrowerDetailsWorkflow
          key={borrowerDetails.borrower_id}
          borrower={borrowerDetails}
          detailsLoadState={currentDetailsLoadState}
          onRetryDetails={() => setDetailsRetry((retry) => retry + 1)}
          onLoadDamageFlags={fetchDamageFlags}
          onViewBorrowingRecords={viewBorrowingRecords}
          onCreateDamageFlag={async (payload) => {
            const result = await createDamageFlag(payload)
            refreshBorrowerStatus()
            return result
          }}
          onResolveDamageFlag={async (flagId, resolutionReason) => {
            const result = await resolveDamageFlag(
              borrowerDetails.borrower_id,
              flagId,
              resolutionReason,
            )
            refreshBorrowerStatus()
            return result
          }}
          onUpdateDamageFlag={async (flagId, payload: DamageFlagUpdateInput) => {
            const result = await updateDamageFlag(
              borrowerDetails.borrower_id,
              flagId,
              payload,
            )
            refreshBorrowerStatus()
            return result
          }}
          equipmentOptions={equipmentOptions}
          equipmentOptionsError={equipmentOptionsError}
          certificationOptions={certificationsResult?.options}
          certificationOptionsError={certificationsResult?.error}
          onRetryCertificationOptions={() => setCertificationsRetry((retry) => retry + 1)}
          onRetryEquipmentOptions={() => setEquipmentRetry((retry) => retry + 1)}
          onClose={() => setSelectedBorrower(null)}
          onSave={handleSaveBorrower}
        />
      )}
    </>
  )
}