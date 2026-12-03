// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import {
  AnnualBorrowerImportRequestError,
  importAnnualBorrowerRoster,
} from '../features/borrowers/api'
import ImportRecordsPanel from '../features/importExport/components/ImportRecordsPanel'

vi.mock('../features/borrowers/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../features/borrowers/api')>()
  return { ...actual, importAnnualBorrowerRoster: vi.fn() }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('ImportRecordsPanel annual borrower upload', () => {
  it('uploads the selected roster and displays reconciliation results', async () => {
    vi.mocked(importAnnualBorrowerRoster).mockResolvedValue({
      year: 2026,
      created_count: 2,
      existing_count: 1,
      authorized_count: 3,
      deauthorized_count: 4,
      newly_enrolled_borrowers: [
        { unb_id: 'UNB-NEW', display_name: 'New Borrower', record_created: true },
        { unb_id: 'UNB-EXISTING', display_name: 'Returning Borrower', record_created: false },
      ],
      deauthorized_borrowers: [
        { unb_id: 'UNB-OLD', display_name: 'Former Borrower' },
      ],
      borrowers_with_outstanding_loans: [
        {
          unb_id: 'UNB-OLD',
          display_name: 'Former Borrower',
          active_loans_count: 2,
        },
      ],
    })
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <ImportRecordsPanel />
      </MemoryRouter>,
    )

    await user.upload(
      screen.getByLabelText('Annual borrower list file'),
      new File(['ID,Username,Year\n101,ada,2026\n'], 'annual.txt', {
        type: 'text/plain',
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Import Borrowers' }))

    expect(importAnnualBorrowerRoster).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'annual.txt' }),
    )
    expect((await screen.findByRole('status', {
      name: 'Annual borrower list imported',
    })).textContent).toContain(
      'Annual borrower list for 2026 imported successfully.',
    )
    expect(screen.getByRole('link', { name: 'View Borrowers' }).getAttribute('href'))
      .toBe('/borrowers')
    for (const [label, count] of [
      ['New Borrowers Added', '2'],
      ['Existing Borrowers Matched', '1'],
      ['Total Authorized', '3'],
      ['Authorizations Removed', '4'],
    ]) {
      const cardLabel = screen.getByText(label)
      expect(cardLabel.parentElement?.textContent).toContain(count)
    }

    expect(screen.getByRole('button', { name: 'View Reconciliation Details' })
      .getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('region', { name: 'Reconciliation details' })).toBeNull()
    expect(screen.getByRole('status', { name: 'Outstanding loan warning' }).textContent)
      .toContain('1 deauthorized borrower has outstanding loans.')
    const warningLoanLink = screen.getByRole('link', { name: 'View Lending records' })
    expect(warningLoanLink.getAttribute('href')).toBe('/loans?borrower_unb_id=UNB-OLD')

    await user.click(screen.getByRole('button', { name: 'View Reconciliation Details' }))
    expect(screen.getByRole('button', { name: 'View Reconciliation Details' })
      .getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(/New borrower record/)).toBeTruthy()
    expect(screen.getByText(/Existing borrower newly authorized/)).toBeTruthy()
    expect(screen.getByText('New Borrower')).toBeTruthy()
    expect(screen.getByText('UNB-NEW')).toBeTruthy()
    expect(screen.getAllByText('Former Borrower')).toHaveLength(3)
    expect(screen.getAllByRole('link', { name: 'View Lending records' })).toHaveLength(2)
    await user.click(screen.getByRole('button', { name: 'View Reconciliation Details' }))
    expect(screen.getByRole('button', { name: 'View Reconciliation Details' })
      .getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('region', { name: 'Reconciliation details' })).toBeNull()
  })

  it('shows row errors and states that an invalid upload was not applied', async () => {
    vi.mocked(importAnnualBorrowerRoster).mockRejectedValue(
      new AnnualBorrowerImportRequestError(400, {
        rows: [{ line: 3, errors: ['Username is required.'] }],
      }),
    )
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <ImportRecordsPanel />
      </MemoryRouter>,
    )

    await user.upload(
      screen.getByLabelText('Annual borrower list file'),
      new File(['invalid'], 'annual.csv', { type: 'text/csv' }),
    )
    await user.click(screen.getByRole('button', { name: 'Import Borrowers' }))

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Line 3: Username is required.',
    )
    expect(screen.getByRole('alert').textContent).toContain(
      'No changes were applied.',
    )
  })

  it('keeps the equipment spreadsheet import placeholder beside the annual upload', () => {
    render(
      <MemoryRouter>
        <ImportRecordsPanel />
      </MemoryRouter>,
    )

    expect(
      screen.getByRole('heading', {
        name: 'Equipment spreadsheet import is not available yet',
      }),
    ).toBeTruthy()
    expect(screen.getByLabelText('Annual borrower list file')).toBeTruthy()
  })

  it('clears a prior success result when a later upload fails', async () => {
    vi.mocked(importAnnualBorrowerRoster)
      .mockResolvedValueOnce({
        year: 2026,
        created_count: 0,
        existing_count: 0,
        authorized_count: 0,
        deauthorized_count: 0,
        newly_enrolled_borrowers: [],
        deauthorized_borrowers: [],
        borrowers_with_outstanding_loans: [],
      })
      .mockRejectedValueOnce(
        new AnnualBorrowerImportRequestError(400, {
          rows: [{ line: 2, errors: ['Year must be between 1000 and 9999.'] }],
        }),
      )
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <ImportRecordsPanel />
      </MemoryRouter>,
    )
    const fileInput = screen.getByLabelText('Annual borrower list file')

    await user.upload(
      fileInput,
      new File(['ID,Username,Year\n101,ada,2026\n'], 'annual-2026.csv', {
        type: 'text/csv',
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Import Borrowers' }))
    expect(
      await screen.findByText('Annual borrower list for 2026 imported successfully.'),
    ).toBeTruthy()

    await user.upload(
      fileInput,
      new File(['ID,Username,Year\n101,ada,0999\n'], 'annual-invalid.csv', {
        type: 'text/csv',
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Import Borrowers' }))

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Year must be between 1000 and 9999.',
    )
    expect(
      screen.queryByText('Annual borrower list for 2026 imported successfully.'),
    ).toBeNull()
  })

  it('shows empty states for reconciliation categories without borrowers', async () => {
    vi.mocked(importAnnualBorrowerRoster).mockResolvedValue({
      year: 2026,
      created_count: 0,
      existing_count: 0,
      authorized_count: 0,
      deauthorized_count: 0,
      newly_enrolled_borrowers: [],
      deauthorized_borrowers: [],
      borrowers_with_outstanding_loans: [],
    })
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <ImportRecordsPanel />
      </MemoryRouter>,
    )

    await user.upload(
      screen.getByLabelText('Annual borrower list file'),
      new File(['ID,Username,Year\n'], 'annual-empty.csv', {
        type: 'text/csv',
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Import Borrowers' }))
    await screen.findByText('Annual borrower list for 2026 imported successfully.')

    expect(screen.queryByRole('status', { name: 'Outstanding loan warning' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'View Reconciliation Details' }))
    expect(
      screen.getByText('No borrowers were newly enrolled or newly authorized.'),
    ).toBeTruthy()
    expect(screen.getByText('No borrowers had authorization deactivated.')).toBeTruthy()
    expect(
      screen.getByText('No deauthorized borrowers have outstanding loans.'),
    ).toBeTruthy()
  })
})
