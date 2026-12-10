
/**
 * @vitest-environment jsdom
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router'

import LendingPage from '../pages/LendingPage'
import { fetchLoans } from '../features/lending/api'
import type { LoanRecord } from '../features/lending/types'

vi.mock('../features/lending/api', () => ({
  fetchLoans: vi.fn(),
  LoanLookupError: class LoanLookupError extends Error {
    status: number

    constructor(status: number) {
      super('Loan lookup failed')
      this.status = status
    }
  },
}))

const mockedFetchLoans = vi.mocked(fetchLoans)

function renderLendingPage(initialEntries = ['/loans']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <LendingPage />
    </MemoryRouter>,
  )
}

const sampleLoan: LoanRecord = {
  loan_id: 1,
  asset_id: 10,
  asset_identifier: 'ECE-010',
  equipment_name: 'Oscilloscope',
  borrower_id: 5,
  borrower_unb_id: 'UNB-005',
  borrower_name: 'Ada Lovelace',
  checkout_date: '2026-11-01',
  expected_return_date: '2026-11-20',
  actual_return_date: null,
  return_condition: null,
  status: 'on_loan',
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('LendingPage review improvements', () => {
  it('debounces search requests by 300 milliseconds', async () => {
    mockedFetchLoans.mockResolvedValue([sampleLoan])

    renderLendingPage()

    await waitFor(() => {
      expect(mockedFetchLoans).toHaveBeenCalledTimes(1)
    })

    const search = screen.getByRole('searchbox', {
      name: 'Search loans',
    })

    fireEvent.change(search, {
      target: { value: 'A' },
    })

    fireEvent.change(search, {
      target: { value: 'Ad' },
    })

    fireEvent.change(search, {
      target: { value: 'Ada' },
    })

    // No new request should happen immediately.
    expect(mockedFetchLoans).toHaveBeenCalledTimes(1)

    // Wait for the debounce interval.
    await waitFor(
      () => {
        expect(mockedFetchLoans).toHaveBeenCalledTimes(2)
      },
      { timeout: 1500 },
    )

    expect(mockedFetchLoans).toHaveBeenLastCalledWith(
      expect.any(Object),
      'Ada',
    )
  })

  it('keeps existing loans visible while refreshing results', async () => {
    let resolveRefresh!: (loans: LoanRecord[]) => void

    mockedFetchLoans
      .mockResolvedValueOnce([sampleLoan])
      .mockImplementationOnce(
        () =>
          new Promise<LoanRecord[]>((resolve) => {
            resolveRefresh = resolve
          }),
      )

    renderLendingPage()

    await waitFor(() => {
      expect(screen.getByText('Oscilloscope')).toBeTruthy()
    })

    fireEvent.change(
      screen.getByRole('searchbox', {
        name: 'Search loans',
      }),
      {
        target: { value: 'camera' },
      },
    )

    await waitFor(
      () => {
        expect(mockedFetchLoans).toHaveBeenCalledTimes(2)
      },
      { timeout: 1500 },
    )

    // Old data must remain visible during the pending request.
    expect(screen.getByText('Oscilloscope')).toBeTruthy()
    expect(
      screen.getByText('Updating lending records...'),
    ).toBeTruthy()

    await act(async () => {
      resolveRefresh([])
    })

    await waitFor(() => {
      expect(screen.getByText('No loans found.')).toBeTruthy()
    })
  })

  it('shows the number of active filters and hides zero', async () => {
    mockedFetchLoans.mockResolvedValue([sampleLoan])

    renderLendingPage()

    const filterButton = screen.getByRole('button', {
      name: /filters/i,
    })

    // No active filters: no count badge.
    expect(filterButton.textContent).not.toMatch(/\d/)

    fireEvent.click(filterButton)

    fireEvent.change(screen.getByLabelText('Loan state'), {
      target: { value: 'overdue' },
    })

    fireEvent.change(screen.getByLabelText('Asset status'), {
      target: { value: 'under_maintenance' },
    })

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Apply Filters',
      }),
    )

    // Two non-default filters should produce a count of 2.
    expect(filterButton.textContent).toContain('2')

    fireEvent.click(filterButton)

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Reset',
      }),
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Apply Filters',
      }),
    )

    expect(filterButton.textContent).not.toMatch(/\d/)
  })

  it('initializes loan search from the URL query string', async () => {
    mockedFetchLoans.mockResolvedValue([])

    renderLendingPage(['/loans?search=0000022'])

    expect(screen.getByRole('searchbox', { name: 'Search loans' })).toHaveProperty(
      'value',
      '0000022',
    )
    await waitFor(() => {
      expect(mockedFetchLoans).toHaveBeenCalledWith(expect.any(Object), '0000022')
    })
  })

  it('filters lending history by the exact asset ID from the URL', async () => {
    mockedFetchLoans.mockResolvedValue([sampleLoan])

    renderLendingPage(['/loans?asset_id=10'])

    expect(screen.getByText(/Showing lending history for asset ID/).textContent)
      .toContain('10')
    await waitFor(() => {
      expect(mockedFetchLoans).toHaveBeenCalledWith(
        expect.any(Object),
        '',
        undefined,
        '10',
      )
    })

    fireEvent.click(screen.getByRole('button', { name: 'Clear asset filter' }))

    await waitFor(() => {
      expect(mockedFetchLoans).toHaveBeenLastCalledWith(expect.any(Object), '')
    })
    expect(screen.queryByText(/Showing lending history for asset ID/)).toBeNull()
  })

  it('filters to the exact borrower and clears only that filter', async () => {
    mockedFetchLoans.mockResolvedValue([sampleLoan])

    renderLendingPage([
      '/loans?borrower_unb_id=UNB-005&search=oscilloscope',
    ])

    expect(screen.getByText(/Showing borrowing records for borrower UNB ID/).textContent)
      .toContain('UNB-005')
    await waitFor(() => {
      expect(mockedFetchLoans).toHaveBeenCalledWith(
        expect.objectContaining({ loanState: 'all' }),
        'oscilloscope',
        'UNB-005',
      )
    })

    fireEvent.click(screen.getByRole('button', { name: /filters/i }))
    fireEvent.change(screen.getByLabelText('Loan state'), {
      target: { value: 'overdue' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Apply Filters' }))

    await waitFor(() => {
      expect(mockedFetchLoans).toHaveBeenLastCalledWith(
        expect.objectContaining({ loanState: 'overdue' }),
        'oscilloscope',
        'UNB-005',
      )
    })

    fireEvent.click(screen.getByRole('button', { name: 'Clear borrower filter' }))

    await waitFor(() => {
      expect(mockedFetchLoans).toHaveBeenLastCalledWith(
        expect.objectContaining({ loanState: 'overdue' }),
        'oscilloscope',
      )
    })
    expect(
      screen.queryByText(/Showing borrowing records for borrower UNB ID/),
    ).toBeNull()
  })
})
