// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderToString } from 'react-dom/server'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AppRoutes from '../AppRoutes'
import {
  BorrowerRequestError,
  type BorrowerDetailsRecord,
  type BorrowerRecord,
} from '../features/borrowers/api'
import { EMPTY_BORROWER_FILTERS } from '../features/borrowers/types'
import BorrowerPagination from '../features/borrowers/components/BorrowerPagination'
import BorrowerTable from '../features/borrowers/components/BorrowerTable'
import BorrowersPage from '../pages/BorrowersPage'
import { technicianAuth, withAuth } from './authTestUtils'

const {
  useBorrowersMock,
  fetchBorrowerDetailsMock,
  fetchAllAssetsMock,
  fetchDamageFlagsMock,
  createBorrowerMock,
  updateBorrowerMock,
  createDamageFlagMock,
  resolveDamageFlagMock,
  updateDamageFlagMock,
  refreshBorrowersMock,
} = vi.hoisted(() => ({
  useBorrowersMock: vi.fn(),
  fetchBorrowerDetailsMock: vi.fn(),
  fetchAllAssetsMock: vi.fn(),
  fetchDamageFlagsMock: vi.fn(),
  createBorrowerMock: vi.fn(),
  updateBorrowerMock: vi.fn(),
  createDamageFlagMock: vi.fn(),
  resolveDamageFlagMock: vi.fn(),
  updateDamageFlagMock: vi.fn(),
  refreshBorrowersMock: vi.fn(),
}))

vi.mock('../features/borrowers/hooks/useBorrowers', () => ({
  default: useBorrowersMock,
}))

vi.mock('../features/borrowers/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../features/borrowers/api')>()
  return {
    ...actual,
    fetchBorrowerDetails: fetchBorrowerDetailsMock,
    createBorrower: createBorrowerMock,
    updateBorrower: updateBorrowerMock,
  }
})

vi.mock('../features/assets/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../features/assets/api')>()
  return {
    ...actual,
    fetchAllAssets: fetchAllAssetsMock,
  }
})

vi.mock('../features/borrowers/damageFlagsApi', () => ({
  fetchDamageFlags: fetchDamageFlagsMock,
  createDamageFlag: createDamageFlagMock,
  resolveDamageFlag: resolveDamageFlagMock,
  updateDamageFlag: updateDamageFlagMock,
}))

const defaultBorrowerList = {
  borrowers: [],
  errorMessage: '',
  isLoading: true,
  pageCount: 1,
  pageSize: 20,
  totalCount: 0,
  refresh: refreshBorrowersMock,
}

beforeEach(() => {
  useBorrowersMock.mockReturnValue(defaultBorrowerList)
  fetchBorrowerDetailsMock.mockImplementation(async (borrowerId: number) => ({
    borrower_id: borrowerId,
    unb_id: borrowerId === 22 ? '0000022' : '0000023',
    first_name: borrowerId === 22 ? 'Ada' : 'Riley',
    last_name: borrowerId === 22 ? 'Lovelace' : '',
    username: '',
    active_loans_count: borrowerId === 22 ? 1 : 0,
    eligibility_status: 'unavailable',
    standing: 'good_standing',
    negligent_damage_flag: false,
    unresolved_damage_flag_count: 0,
    damage_warning_level: 'no_warning',
    damage_eligible: true,
    is_manual_enrollment: false,
  }))
  fetchAllAssetsMock.mockResolvedValue([])
  createBorrowerMock.mockResolvedValue({
    borrower_id: 50,
    unb_id: '0000050',
    first_name: 'New',
    last_name: 'Borrower',
    username: '',
    active_loans_count: 0,
    eligibility_status: 'ineligible',
    standing: 'good_standing',
  })
  updateBorrowerMock.mockResolvedValue({
    borrower_id: 22,
    unb_id: '0000022',
    display_name: 'Adeline Lovelace',
    first_name: 'Adeline',
    last_name: 'Lovelace',
    username: '',
    active_loans_count: 1,
    eligibility_status: 'unavailable',
    standing: 'good_standing',
    negligent_damage_flag: false,
    unresolved_damage_flag_count: 0,
    damage_warning_level: 'no_warning',
    damage_eligible: true,
    is_manual_enrollment: false,
  })
  fetchDamageFlagsMock.mockResolvedValue({
    count: 0,
    results: [],
    summary: {
      unresolved_count: 0,
      warning_level: 'no_warning',
      damage_eligible: true,
    },
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderAtBorrowers(auth = technicianAuth): string {
  return renderToString(
    <MemoryRouter initialEntries={['/borrowers']}>
      {withAuth(<AppRoutes />, auth)}
    </MemoryRouter>,
  )
}

function renderBorrowersPage(initialEntries = ['/borrowers']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <BorrowersPage />
    </MemoryRouter>,
  )
}

function CurrentLocation() {
  const location = useLocation()
  return <output data-testid="current-location">{location.pathname}{location.search}</output>
}

describe('Borrowers route', () => {
  it('renders the borrower list loading state and role-gated navigation', () => {
    const html = renderAtBorrowers()

    expect(html).toContain('>Borrowers</h1>')
    expect(html).toContain('Search name, username, or UNB ID...')
    expect(html).toContain('Loading borrower records')
    expect(html).toContain('UNB ID')
    expect(html).toContain('Borrower Name')
    expect(html).toContain('Eligibility Status')
    expect(html).toContain('Standing')
    expect(html).toContain('Active Loans')
    expect(html).toContain('Borrower eligibility covers annual authorization')
    expect(html).toContain('href="/borrowers"')
    expect(html).toContain('Add Borrower')
    expect(html).not.toContain('Page not found')
  })

  it('denies Faculty access and hides borrower navigation', () => {
    const facultyAuth = {
      ...technicianAuth,
      user: {
        ...technicianAuth.user!,
        role: 'FACULTY' as const,
        role_label: 'Faculty',
      },
    }
    const html = renderAtBorrowers(facultyAuth)

    expect(html).toContain('Access denied')
    expect(html).not.toContain('href="/borrowers"')
    expect(html).not.toContain('Loading borrower records')
  })

  it('allows Administrator access', () => {
    const adminAuth = {
      ...technicianAuth,
      user: {
        ...technicianAuth.user!,
        role: 'ADMINISTRATOR' as const,
        role_label: 'Administrator',
      },
    }

    expect(renderAtBorrowers(adminAuth)).toContain('Loading borrower records')
  })
})

describe('BorrowerTable', () => {
  const borrower: BorrowerRecord = {
    borrower_id: 1,
    unb_id: '0000101',
    first_name: 'Ada',
    last_name: 'Lovelace',
    username: '',
    active_loans_count: 2,
    eligibility_status: 'unavailable',
    standing: 'good_standing',
  }

  function renderTable(
    borrowers: BorrowerRecord[],
    options: { errorMessage?: string; appliedSearch?: string } = {},
  ): string {
    return renderToString(
      <BorrowerTable
        appliedSearch={options.appliedSearch ?? ''}
        borrowers={borrowers}
        errorMessage={options.errorMessage ?? ''}
        isLoading={false}
        onViewDetails={() => {}}
      />,
    )
  }

  it('renders the backend-derived columns in order', () => {
    const html = renderTable([borrower])

    expect(html).toContain('0000101')
    expect(html).toContain('Ada Lovelace')
    const headers = [
      '>UNB ID</th>',
      '>Borrower Name</th>',
      '>Eligibility Status</th>',
      '>Standing</th>',
      '>Active Loans</th>',
    ].map((header) => html.indexOf(header))
    expect(headers.every((index) => index >= 0)).toBe(true)
    expect(headers).toEqual([...headers].sort((a, b) => a - b))
    expect(html).toContain('min-w-[860px] table-fixed')
    expect(html).toContain('title="Ada Lovelace"')
    expect(html).toContain('text-center tabular-nums')
    expect(html).toContain('Unavailable')
    expect(html).toContain('Good Standing')
    expect(html).toContain('>2</td>')
  })

  it('renders Eligible with the success badge tone', () => {
    const html = renderTable([{ ...borrower, eligibility_status: 'eligible' }])

    expect(html).toContain('badge-success')
    expect(html).toContain('>Eligible</span>')
  })

  it('uses the imported username when a borrower has no recorded name', () => {
    const importedBorrower = {
      ...borrower,
      borrower_id: 24,
      unb_id: '0000024',
      first_name: '',
      last_name: '',
      username: 'imported-user',
    }

    expect(renderTable([importedBorrower])).toContain('imported-user')
  })

  it('opens details from borrower cells while preserving the selected borrower identity', async () => {
    const user = userEvent.setup()
    const onViewDetails = vi.fn()
    const secondBorrower = { ...borrower, borrower_id: 22, unb_id: '0000022' }
    render(
      <BorrowerTable
        appliedSearch=""
        borrowers={[borrower, secondBorrower]}
        errorMessage=""
        isLoading={false}
        onViewDetails={onViewDetails}
      />,
    )

    const row = screen.getByRole('row', {
      name: 'View details for Ada Lovelace, UNB ID 0000022',
    })
    await user.click(within(row).getByText('0000022'))
    await user.click(within(row).getByText('Ada Lovelace'))
    await user.click(within(row).getByText('Unavailable'))

    expect(onViewDetails).toHaveBeenCalledTimes(3)
    expect(onViewDetails).toHaveBeenNthCalledWith(1, secondBorrower)
    expect(onViewDetails).toHaveBeenNthCalledWith(2, secondBorrower)
    expect(onViewDetails).toHaveBeenNthCalledWith(3, secondBorrower)
    expect(screen.queryByRole('button', { name: /view details/i })).toBeNull()
  })

  it('supports Enter and Space on a visibly focusable borrower row', async () => {
    const user = userEvent.setup()
    const onViewDetails = vi.fn()
    render(
      <BorrowerTable
        appliedSearch=""
        borrowers={[borrower]}
        errorMessage=""
        isLoading={false}
        onViewDetails={onViewDetails}
      />,
    )

    const row = screen.getByRole('row', {
      name: 'View details for Ada Lovelace, UNB ID 0000101',
    })
    expect(row.tabIndex).toBe(0)
    expect(row.className).toContain('hover:bg-page')
    expect(row.className).toContain('focus-visible:outline-primary')

    await user.tab()
    expect(document.activeElement).toBe(row)
    await user.keyboard('{Enter}')
    expect(onViewDetails).toHaveBeenCalledWith(borrower)

    onViewDetails.mockClear()
    await user.keyboard(' ')
    expect(onViewDetails).toHaveBeenCalledOnce()
    expect(onViewDetails).toHaveBeenCalledWith(borrower)
  })

  it('does not open borrower details from an independent nested control', async () => {
    const user = userEvent.setup()
    const onViewDetails = vi.fn()
    render(
      <BorrowerTable
        appliedSearch=""
        borrowers={[borrower]}
        errorMessage=""
        isLoading={false}
        onViewDetails={onViewDetails}
      />,
    )

    const row = screen.getByRole('row', {
      name: 'View details for Ada Lovelace, UNB ID 0000101',
    })
    const nestedControl = document.createElement('button')
    nestedControl.textContent = 'Other row action'
    const cell = row.querySelector('td')
    if (!cell) throw new Error('Expected borrower row to contain a table cell.')
    cell.append(nestedControl)

    await user.click(nestedControl)
    await user.keyboard('{Enter}')

    expect(onViewDetails).not.toHaveBeenCalled()
  })

  it('shows a distinct empty message for a search with no matches', () => {
    expect(renderTable([], { appliedSearch: 'not found' })).toContain(
      'No borrowers match the current search and filters.',
    )
  })

  it('shows a load-failure message instead of the empty message on error', () => {
    const html = renderTable([], { errorMessage: 'Request failed.' })

    expect(html).toContain('The borrower list could not be loaded.')
    expect(html).not.toContain('No active borrowers are available.')
  })

  it('renders pagination controls for the current result page', () => {
    const html = renderToString(
      <BorrowerPagination
        currentPage={2}
        isLoading={false}
        onPageChange={() => {}}
        pageCount={3}
        pageSize={20}
        totalCount={45}
      />,
    )

    expect(html).toContain('Showing 21–40 of 45 borrowers')
    expect(html).toMatch(/Page <!-- -->2<!-- --> of <!-- -->3/)
    expect(html).toContain('aria-label="Borrower list pagination"')
  })
})

describe('Borrower filters', () => {
  it('applies search and all draft filters together, resets pagination, and clears them all', async () => {
    const user = userEvent.setup()
    useBorrowersMock.mockReturnValue({
      ...defaultBorrowerList,
      isLoading: false,
      pageCount: 3,
      totalCount: 45,
    })
    renderBorrowersPage()

    await user.type(screen.getByRole('searchbox', { name: 'Search borrowers' }), '  ada ')
    await user.click(screen.getByRole('button', { name: 'Filters' }))
    await user.selectOptions(screen.getByLabelText('Eligibility Status'), 'eligible')
    await user.selectOptions(screen.getByLabelText('Standing'), 'first_warning')
    await user.selectOptions(screen.getByLabelText('Active Loans'), 'no_loans')
    await user.click(screen.getByRole('button', { name: 'Apply Filters' }))

    expect(useBorrowersMock.mock.calls.at(-1)).toEqual([
      1,
      'ada',
      {
        eligibility_status: 'eligible',
        standing: 'first_warning',
        active_loans: 'no_loans',
      },
    ])

    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(useBorrowersMock.mock.calls.at(-1)?.[0]).toBe(2)

    await user.clear(screen.getByRole('searchbox', { name: 'Search borrowers' }))
    await user.type(screen.getByRole('searchbox', { name: 'Search borrowers' }), 'other')
    await user.click(screen.getByRole('button', { name: 'Filters (3)' }))
    await user.selectOptions(screen.getByLabelText('Eligibility Status'), 'unavailable')
    await user.selectOptions(screen.getByLabelText('Standing'), 'overdue')
    await user.selectOptions(screen.getByLabelText('Active Loans'), 'has_loans')
    await user.click(screen.getByRole('button', { name: 'Reset' }))

    expect(screen.getByRole('searchbox', { name: 'Search borrowers' })).toHaveProperty('value', 'other')
    expect(screen.queryByRole('dialog', { name: 'Filter borrowers' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Filters' })).toBeTruthy()
    expect(useBorrowersMock.mock.calls.at(-1)).toEqual([
      1,
      'ada',
      EMPTY_BORROWER_FILTERS,
    ])
  })

  it('keeps unapplied filters out of results and closes accessibly', async () => {
    const user = userEvent.setup()
    useBorrowersMock.mockReturnValue({
      ...defaultBorrowerList,
      isLoading: false,
    })
    renderBorrowersPage()

    const filterButton = screen.getByRole('button', { name: 'Filters' })
    await user.click(filterButton)
    await user.selectOptions(screen.getByLabelText('Eligibility Status'), 'eligible')
    await user.click(screen.getByRole('button', { name: 'Close filters' }))

    expect(filterButton.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(filterButton)
    expect(useBorrowersMock.mock.calls.at(-1)?.[2]).toEqual(EMPTY_BORROWER_FILTERS)

    await user.click(filterButton)
    await user.selectOptions(screen.getByLabelText('Standing'), 'overdue')
    await user.keyboard('{Escape}')

    expect(filterButton.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(filterButton)
    expect(useBorrowersMock.mock.calls.at(-1)?.[2]).toEqual(EMPTY_BORROWER_FILTERS)

    await user.click(filterButton)
    await user.selectOptions(screen.getByLabelText('Active Loans'), 'has_loans')
    await user.click(screen.getByRole('searchbox', { name: 'Search borrowers' }))

    expect(filterButton.getAttribute('aria-expanded')).toBe('false')
    expect(useBorrowersMock.mock.calls.at(-1)?.[2]).toEqual(EMPTY_BORROWER_FILTERS)
  })

  it('shows only applied filters and keeps the right-aligned popover unclipped', async () => {
    const user = userEvent.setup()
    useBorrowersMock.mockReturnValue({
      ...defaultBorrowerList,
      isLoading: false,
    })
    renderBorrowersPage()

    await user.click(screen.getByRole('button', { name: 'Filters' }))
    await user.selectOptions(screen.getByLabelText('Eligibility Status'), 'ineligible')
    expect(screen.getByRole('button', { name: 'Filters' })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Apply Filters' }))

    const filterButton = screen.getByRole('button', { name: 'Filters (1)' })
    expect(filterButton.getAttribute('aria-expanded')).toBe('false')

    await user.click(filterButton)
    const popover = screen.getByRole('dialog', { name: 'Filter borrowers' })
    const resultsPanel = screen.getByRole('region', { name: 'Borrower search results' })
    expect(popover.className).toContain('right-0')
    expect(popover.className).toContain('z-50')
    expect(resultsPanel.className).toContain('overflow-visible')
  })

  it('explains general eligibility separately from equipment-specific certification checks', async () => {
    const user = userEvent.setup()
    renderBorrowersPage()

    expect(screen.getByText(
      'Borrower eligibility covers annual authorization, overdue loans, and reviewed damage. Required certifications are checked for each equipment type at checkout.',
    )).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Filters' }))
    expect(screen.getByRole('option', { name: 'Eligible' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close filters' }))
  })

  it('refreshes after creating a borrower instead of inserting an unfiltered local row', async () => {
    const user = userEvent.setup()
    useBorrowersMock.mockReturnValue({
      ...defaultBorrowerList,
      isLoading: false,
    })
    renderBorrowersPage()

    await user.click(screen.getByRole('button', { name: 'Filters' }))
    await user.selectOptions(screen.getByLabelText('Eligibility Status'), 'ineligible')
    await user.click(screen.getByRole('button', { name: 'Apply Filters' }))
    await user.click(screen.getByRole('button', { name: /Add Borrower/ }))
    const addDialog = screen.getByRole('dialog', { name: 'Add Borrower' })
    expect(within(addDialog).queryByText('Eligible (Automatic)')).toBeNull()
    await user.type(screen.getByLabelText('UNB ID *'), '0000050')
    await user.type(screen.getByLabelText('Borrower Name *'), 'New Multi Part Borrower')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(createBorrowerMock).toHaveBeenCalledOnce())
    expect(refreshBorrowersMock).toHaveBeenCalledOnce()
    expect(useBorrowersMock.mock.calls.at(-1)).toEqual([
      1,
      '',
      {
        eligibility_status: 'ineligible',
        standing: '',
        active_loans: '',
      },
    ])
    expect(createBorrowerMock).toHaveBeenCalledWith({
      unb_id: '0000050',
      display_name: 'New Multi Part Borrower',
    })
    expect(screen.queryByText('New Borrower')).toBeNull()
  })

  it('refreshes the filtered list and borrower details after a damage warning changes', async () => {
    const user = userEvent.setup()
    useBorrowersMock.mockReturnValue({
      ...defaultBorrowerList,
      borrowers: [
        {
          borrower_id: 22,
          unb_id: '0000022',
          first_name: 'Ada',
          last_name: 'Lovelace',
          username: '',
          active_loans_count: 0,
          eligibility_status: 'unavailable',
          standing: 'good_standing',
        },
      ],
      isLoading: false,
      totalCount: 1,
    })
    fetchAllAssetsMock.mockResolvedValue([
      { asset_id: 7, name: 'Oscilloscope', asset_identifier: 'SHOP-7' },
    ])
    createDamageFlagMock.mockResolvedValue({
      damage_flag: {
        id: 'flag-3',
        borrower_id: 22,
        borrower_name: 'Ada Lovelace',
        equipment_id: 7,
        equipment_name: 'Oscilloscope',
        incident_date: '2026-03-15',
        reason: 'Screen damaged',
        status: 'unresolved',
        created_at: '2026-03-15T12:00:00Z',
        reviewed: true,
      },
      summary: {
        unresolved_count: 1,
        warning_level: 'first_warning',
        damage_eligible: true,
      },
    })
    renderBorrowersPage()

    await user.click(screen.getByRole('row', {
      name: 'View details for Ada Lovelace, UNB ID 0000022',
    }))
    await user.click(screen.getByRole('button', { name: 'Manage Damage Flags' }))
    await user.click(await screen.findByRole('button', { name: 'Record Damage Flag' }))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Equipment' }), '7')
    await user.type(screen.getByLabelText(/Incident date/i), '2026-03-15')
    await user.type(screen.getByLabelText('Reason'), 'Screen damaged')
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(createDamageFlagMock).toHaveBeenCalledOnce())
    expect(refreshBorrowersMock).toHaveBeenCalledOnce()
    expect(fetchBorrowerDetailsMock).toHaveBeenCalledTimes(2)
  })

  it('refreshes the list after an update so active search filters are reapplied', async () => {
    const user = userEvent.setup()
    useBorrowersMock.mockReturnValue({
      ...defaultBorrowerList,
      borrowers: [
        {
          borrower_id: 22,
          unb_id: '0000022',
          first_name: 'Ada',
          last_name: 'Lovelace',
          username: '',
          active_loans_count: 0,
          eligibility_status: 'ineligible',
          standing: 'good_standing',
        },
      ],
      isLoading: false,
      totalCount: 1,
    })
    renderBorrowersPage()

    await user.type(screen.getByRole('searchbox', { name: 'Search borrowers' }), 'Ada')
    await user.click(screen.getByRole('button', { name: 'Filters' }))
    await user.selectOptions(screen.getByLabelText('Eligibility Status'), 'ineligible')
    await user.click(screen.getByRole('button', { name: 'Apply Filters' }))
    await user.click(screen.getByRole('row', {
      name: 'View details for Ada Lovelace, UNB ID 0000022',
    }))
    await user.clear(screen.getByLabelText('Borrower Name *'))
    await user.type(screen.getByLabelText('Borrower Name *'), 'Adeline Lovelace')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(updateBorrowerMock).toHaveBeenCalledWith(
      22,
      { display_name: 'Adeline Lovelace' },
    ))
    expect(refreshBorrowersMock).toHaveBeenCalledOnce()
    expect(useBorrowersMock.mock.calls.at(-1)).toEqual([
      1,
      'Ada',
      {
        eligibility_status: 'ineligible',
        standing: '',
        active_loans: '',
      },
    ])
  })
})

describe('BorrowersPage details integration', () => {
  const duplicateNameBorrowers: BorrowerRecord[] = [
    {
      borrower_id: 1,
      unb_id: '0000101',
      first_name: 'Ada',
      last_name: 'Lovelace',
      username: '',
      active_loans_count: 0,
      eligibility_status: 'unavailable',
      standing: 'good_standing',
    },
    {
      borrower_id: 22,
      unb_id: '0000022',
      first_name: 'Ada',
      last_name: 'Lovelace',
      username: '',
      active_loans_count: 1,
      eligibility_status: 'unavailable',
      standing: 'good_standing',
    },
    {
      borrower_id: 23,
      unb_id: '0000023',
      first_name: 'Riley',
      last_name: '',
      username: 'riley',
      active_loans_count: 0,
      eligibility_status: 'unavailable',
      standing: 'good_standing',
    },
  ]

  it('opens the selected borrower details with unique identity and API-backed damage status', async () => {
    const user = userEvent.setup()
    useBorrowersMock.mockReturnValue({
      ...defaultBorrowerList,
      borrowers: duplicateNameBorrowers,
      isLoading: false,
      totalCount: duplicateNameBorrowers.length,
    })
    renderBorrowersPage()

    const selectedRow = screen.getByRole('row', {
      name: 'View details for Ada Lovelace, UNB ID 0000022',
    })
    await user.click(within(selectedRow).getByText('Ada Lovelace'))

    const dialog = await screen.findByRole('dialog', { name: 'Ada Lovelace' })
    expect(dialog).toBeTruthy()
    expect(fetchBorrowerDetailsMock).toHaveBeenCalledWith(22, expect.any(AbortSignal))
    expect(within(dialog).getByText('Borrower details · UNB ID 0000022')).toBeTruthy()
    expect(within(dialog).getByText('Good Standing')).toBeTruthy()
    expect(within(dialog).getByText('Unavailable')).toBeTruthy()
    expect(within(dialog).getByText('1', { exact: true })).toBeTruthy()
    expect(within(dialog).getByText(/unresolved incidents/)).toBeTruthy()
    expect(within(dialog).queryByText(/Overall eligibility/i)).toBeNull()
    expect(within(dialog).queryByText(/certification record|overdue equipment|legacy negligent damage indicator|No flag recorded|Flag recorded/i)).toBeNull()

    const borrowingRecordsButton = screen.getByRole('button', { name: 'View Borrowing Records' })
    expect(borrowingRecordsButton.hasAttribute('disabled')).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Manage Damage Flags' }))
    expect(await screen.findByText('No unresolved damage flags.')).toBeTruthy()
    expect(fetchDamageFlagsMock).toHaveBeenCalledWith(22)
    expect(screen.getByRole('button', { name: 'Record Damage Flag' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Resolve Existing Flag' }).hasAttribute('disabled')).toBe(true)
  })

  it('opens Lending with an exact selected-borrower filter', async () => {
    const user = userEvent.setup()
    useBorrowersMock.mockReturnValue({
      ...defaultBorrowerList,
      borrowers: duplicateNameBorrowers,
      isLoading: false,
      totalCount: duplicateNameBorrowers.length,
    })
    render(
      <MemoryRouter initialEntries={['/borrowers']}>
        <BorrowersPage />
        <CurrentLocation />
      </MemoryRouter>,
    )

    await user.click(screen.getByRole('row', {
      name: 'View details for Ada Lovelace, UNB ID 0000022',
    }))
    await user.click(await screen.findByRole('button', { name: 'View Borrowing Records' }))

    expect(screen.getByTestId('current-location').textContent).toBe(
      '/loans?borrower_unb_id=0000022',
    )
  })

  it('supports a borrower with no last name and closes the details workflow', async () => {
    const user = userEvent.setup()
    useBorrowersMock.mockReturnValue({
      ...defaultBorrowerList,
      borrowers: duplicateNameBorrowers,
      isLoading: false,
      totalCount: duplicateNameBorrowers.length,
    })
    renderBorrowersPage()

    await user.click(screen.getByRole('row', {
      name: 'View details for Riley, UNB ID 0000023',
    }))
    expect(await screen.findByRole('dialog', { name: 'Riley' })).toBeTruthy()
    expect(screen.getByText('Borrower details · UNB ID 0000023')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Close borrower details' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('uses an imported username as the details name when both name fields are blank', async () => {
    const user = userEvent.setup()
    const importedBorrower: BorrowerRecord = {
      borrower_id: 24,
      unb_id: '0000024',
      first_name: '',
      last_name: '',
      username: 'imported-user',
      active_loans_count: 0,
      eligibility_status: 'unavailable',
      standing: 'good_standing',
    }
    fetchBorrowerDetailsMock.mockResolvedValueOnce({
      borrower_id: 24,
      unb_id: '0000024',
      first_name: '',
      last_name: '',
      username: 'imported-user',
      active_loans_count: 0,
      eligibility_status: 'unavailable',
      standing: 'good_standing',
      negligent_damage_flag: false,
      unresolved_damage_flag_count: 0,
      damage_warning_level: 'no_warning',
      damage_eligible: true,
      is_manual_enrollment: false,
    })
    useBorrowersMock.mockReturnValue({
      ...defaultBorrowerList,
      borrowers: [importedBorrower],
      isLoading: false,
      totalCount: 1,
    })
    renderBorrowersPage()

    await user.click(screen.getByRole('row', {
      name: 'View details for imported-user, UNB ID 0000024',
    }))

    const dialog = await screen.findByRole('dialog', { name: 'imported-user' })
    expect(within(dialog).getByText('Borrower details · UNB ID 0000024')).toBeTruthy()
  })

  it('shows a retryable detail error and does not apply a late response after close', async () => {
    const user = userEvent.setup()
    fetchBorrowerDetailsMock
      .mockRejectedValueOnce(new BorrowerRequestError(404))
      .mockResolvedValueOnce({
        borrower_id: 22,
        unb_id: '0000022',
        first_name: 'Ada',
        last_name: 'Lovelace',
        username: '',
        active_loans_count: 1,
        eligibility_status: 'unavailable',
        standing: 'good_standing',
        negligent_damage_flag: true,
        is_manual_enrollment: false,
      })
    useBorrowersMock.mockReturnValue({
      ...defaultBorrowerList,
      borrowers: duplicateNameBorrowers,
      isLoading: false,
      totalCount: duplicateNameBorrowers.length,
    })
    renderBorrowersPage()

    await user.click(screen.getByRole('row', {
      name: 'View details for Ada Lovelace, UNB ID 0000022',
    }))
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Unable to load borrower details. This borrower is no longer available.',
    )
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Eligibility Status · Provisional')).toBeTruthy()
    expect(screen.queryByText(/Legacy negligent damage indicator|Flag recorded/)).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Close borrower details' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('ignores stale details when a different borrower is selected', async () => {
    const user = userEvent.setup()
    let resolveFirstRequest: ((record: BorrowerDetailsRecord) => void) | undefined
    let firstRequestSignal: AbortSignal | undefined
    fetchBorrowerDetailsMock.mockImplementation((borrowerId: number, signal: AbortSignal) => {
      if (borrowerId === 22) {
        firstRequestSignal = signal
        return new Promise((resolve) => {
          resolveFirstRequest = resolve
        })
      }
      return Promise.resolve({
        borrower_id: borrowerId,
        unb_id: '0000023',
        first_name: 'Riley',
        last_name: '',
        username: 'riley',
        active_loans_count: 0,
        eligibility_status: 'unavailable',
        standing: 'good_standing',
        negligent_damage_flag: false,
        unresolved_damage_flag_count: 0,
        damage_warning_level: 'no_warning',
        damage_eligible: true,
        is_manual_enrollment: false,
      })
    })
    useBorrowersMock.mockReturnValue({
      ...defaultBorrowerList,
      borrowers: duplicateNameBorrowers,
      isLoading: false,
      totalCount: duplicateNameBorrowers.length,
    })
    renderBorrowersPage()

    await user.click(screen.getByRole('row', {
      name: 'View details for Ada Lovelace, UNB ID 0000022',
    }))
    expect(screen.getByRole('status').textContent).toBe('Loading borrower details…')
    await user.click(screen.getByRole('row', {
      name: 'View details for Riley, UNB ID 0000023',
    }))

    expect(await screen.findByRole('dialog', { name: 'Riley' })).toBeTruthy()
    expect(firstRequestSignal?.aborted).toBe(true)
    await act(async () => {
      resolveFirstRequest?.({
        borrower_id: 22,
        unb_id: '0000022',
        first_name: 'Ada',
        last_name: 'Lovelace',
        username: '',
        active_loans_count: 1,
        eligibility_status: 'unavailable',
        standing: 'good_standing',
        negligent_damage_flag: true,
        unresolved_damage_flag_count: 2,
        damage_warning_level: 'final_warning',
        damage_eligible: true,
        is_manual_enrollment: false,
        certifications: [],
      })
    })
    expect(within(screen.getByRole('dialog', { name: 'Riley' })).getByText('Unavailable')).toBeTruthy()
    expect(screen.queryByText(/Legacy negligent damage indicator|Flag recorded|No flag recorded/)).toBeNull()
    expect(screen.getByText('Borrower details · UNB ID 0000023')).toBeTruthy()
  })
})