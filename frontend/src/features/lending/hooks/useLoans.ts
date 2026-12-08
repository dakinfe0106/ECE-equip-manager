import { useEffect, useState } from 'react'
import { fetchLoans, LoanLookupError } from '../api'
import {
  defaultLoanFilters,
  type LoanFilters,
  type LoanRecord,
} from '../types'

function getErrorMessage(error: unknown): string {
  if (error instanceof LoanLookupError && error.status === 403) {
    return 'You are not authorized to view lending records.'
  }

  return 'Could not load lending records. Please try again.'
}

interface LoanState {
  loans: LoanRecord[]
  errorMessage: string
  resolvedRequest: string | null
}

export default function useLoans(
  filters: LoanFilters = defaultLoanFilters,
  search = '',
  refreshKey = 0,
  borrowerUnbId = '',
  enabled = true,
  assetId = '',
) {
  const requestKey = [
    filters.loanState,
    filters.expectedReturnDateFrom,
    filters.expectedReturnDateTo,
    filters.assetStatus,
    search,
    borrowerUnbId,
    assetId,
    refreshKey,
  ].join('|')

  const [state, setState] = useState<LoanState>({
    loans: [],
    errorMessage: '',
    resolvedRequest: null,
  })

  useEffect(() => {
    if (!enabled) return

    let isCurrent = true

    const request = borrowerUnbId && assetId
      ? fetchLoans(filters, search, borrowerUnbId, assetId)
      : borrowerUnbId
        ? fetchLoans(filters, search, borrowerUnbId)
        : assetId
          ? fetchLoans(filters, search, undefined, assetId)
          : fetchLoans(filters, search)

    request
      .then((response) => {
        if (!isCurrent) return

        setState({
          loans: response,
          errorMessage: '',
          resolvedRequest: requestKey,
        })
      })
      .catch((error: unknown) => {
        if (!isCurrent) return

        setState((previous) => ({
          ...previous,
          errorMessage: getErrorMessage(error),
          resolvedRequest: requestKey,
        }))
      })

    return () => {
      isCurrent = false
    }
  }, [enabled, filters, search, refreshKey, borrowerUnbId, assetId, requestKey])

  return {
    loans: state.loans,
    errorMessage:
      state.resolvedRequest === requestKey
        ? state.errorMessage
        : '',
    isLoading: state.resolvedRequest !== requestKey,
  }
}
