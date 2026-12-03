import { useEffect, useState } from 'react'
import {
  describeBorrowerError,
  fetchBorrowers,
  type BorrowerRecord,
} from '../api'
import {
  EMPTY_BORROWER_FILTERS,
  type BorrowerFilters,
} from '../types'

const pageSize = 20

export default function useBorrowers(
  page: number,
  search: string,
  filters: BorrowerFilters = EMPTY_BORROWER_FILTERS,
) {
  const {
    eligibility_status,
    standing,
    active_loans,
  } = filters

  const filterKey = JSON.stringify([
    eligibility_status,
    standing,
    active_loans,
  ])

  const [result, setResult] = useState<{
    borrowers: BorrowerRecord[]
    errorMessage: string
    page: number
    search: string
    filterKey: string
    refreshVersion: number
    totalCount: number
  } | null>(null)
  const [refreshVersion, setRefreshVersion] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    fetchBorrowers(page, search, controller.signal, {
      eligibility_status,
      standing,
      active_loans,
    }).then(
      (response) => {
        if (!controller.signal.aborted) {
          setResult({
            borrowers: response.results,
            errorMessage: '',
            page,
            search,
            filterKey,
            refreshVersion,
            totalCount: response.count,
          })
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setResult({
            borrowers: [],
            errorMessage: describeBorrowerError(error),
            page,
            search,
            filterKey,
            refreshVersion,
            totalCount: 0,
          })
        }
      },
    )

    return () => controller.abort()
  }, [
    page,
    search,
    filterKey,
    eligibility_status,
    standing,
    active_loans,
    refreshVersion,
  ])

  const current =
    result?.page === page &&
    result.search === search &&
    result.filterKey === filterKey &&
    result.refreshVersion === refreshVersion
      ? result
      : null

  const borrowers = current?.borrowers ?? []
  const totalCount = current?.totalCount ?? 0

  return {
    borrowers,
    errorMessage: current?.errorMessage ?? '',
    isLoading: current === null,
    pageCount: Math.max(1, Math.ceil(totalCount / pageSize)),
    pageSize,
    totalCount,
    refresh: () => setRefreshVersion((version) => version + 1),
  }
}