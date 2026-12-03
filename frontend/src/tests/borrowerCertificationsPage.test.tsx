// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BorrowerDetailsRecord, BorrowerRecord } from '../features/borrowers/api'
import { MemoryRouter } from 'react-router'
import BorrowersPage from '../pages/BorrowersPage'

const {
  useBorrowersMock,
  fetchBorrowerDetailsMock,
  updateBorrowerMock,
  createBorrowerMock,
  fetchAllAssetsMock,
  fetchCertificationsMock,
} = vi.hoisted(() => ({
  useBorrowersMock: vi.fn(),
  fetchBorrowerDetailsMock: vi.fn(),
  updateBorrowerMock: vi.fn(),
  createBorrowerMock: vi.fn(),
  fetchAllAssetsMock: vi.fn(),
  fetchCertificationsMock: vi.fn(),
}))

vi.mock('../features/borrowers/hooks/useBorrowers', () => ({
  default: useBorrowersMock,
}))

vi.mock('../features/borrowers/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../features/borrowers/api')>()
  return {
    ...actual,
    fetchBorrowerDetails: fetchBorrowerDetailsMock,
    updateBorrower: updateBorrowerMock,
    createBorrower: createBorrowerMock,
  }
})

vi.mock('../features/assets/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../features/assets/api')>()
  return {
    ...actual,
    fetchAllAssets: fetchAllAssetsMock,
    fetchCertifications: fetchCertificationsMock,
  }
})

vi.mock('../features/borrowers/damageFlagsApi', () => ({
  fetchDamageFlags: vi.fn(),
  createDamageFlag: vi.fn(),
  resolveDamageFlag: vi.fn(),
  updateDamageFlag: vi.fn(),
}))

const whmis = { certification_id: 1, name: 'WHMIS' }
const eceSafety = { certification_id: 2, name: 'ECE Safety' }

const borrowers: BorrowerRecord[] = [
  {
    borrower_id: 22,
    unb_id: '0000022',
    first_name: 'Ada',
    last_name: 'Lovelace',
    username: 'alovelace',
    display_name: 'Ada Lovelace',
    active_loans_count: 0,
    eligibility_status: 'eligible',
    standing: 'good_standing',
  },
]

const details: BorrowerDetailsRecord = {
  borrower_id: 22,
  unb_id: '0000022',
  first_name: 'Ada',
  last_name: 'Lovelace',
  username: 'alovelace',
  display_name: 'Ada Lovelace',
  active_loans_count: 0,
  eligibility_status: 'eligible',
  standing: 'good_standing',
  negligent_damage_flag: false,
  unresolved_damage_flag_count: 0,
  damage_warning_level: 'no_warning',
  damage_eligible: true,
  is_manual_enrollment: false,
  certifications: [whmis],
}

async function openAda() {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <BorrowersPage />
    </MemoryRouter>,
  )
  const row = screen.getByRole('row', {
    name: 'View details for Ada Lovelace, UNB ID 0000022',
  })
  await user.click(within(row).getByText('Ada Lovelace'))
  await screen.findByRole('dialog', { name: 'Ada Lovelace' })
  return user
}

beforeEach(() => {
  useBorrowersMock.mockReturnValue({
    borrowers,
    errorMessage: '',
    isLoading: false,
    pageCount: 1,
    pageSize: 20,
    totalCount: 1,
    refresh: vi.fn(),
  })
  fetchBorrowerDetailsMock.mockResolvedValue(details)
  fetchAllAssetsMock.mockResolvedValue([])
  fetchCertificationsMock.mockResolvedValue([eceSafety, whmis])
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Borrower certifications on the Borrowers page', () => {
  it('loads the real certification catalog and the borrower assignments', async () => {
    await openAda()

    const whmisChip = await screen.findByRole('button', { name: 'WHMIS' })
    expect(whmisChip.getAttribute('aria-pressed')).toBe('true')
    expect(
      screen.getByRole('button', { name: 'ECE Safety' }).getAttribute('aria-pressed'),
    ).toBe('false')
    expect(fetchCertificationsMock).toHaveBeenCalled()
  })

  it('assigns a certification, saves it, and keeps it after the details refresh', async () => {
    const updated = { ...details, certifications: [whmis, eceSafety] }
    updateBorrowerMock.mockImplementation(async () => {
      fetchBorrowerDetailsMock.mockResolvedValue(updated)
      return updated
    })
    const user = await openAda()

    await user.click(await screen.findByRole('button', { name: 'ECE Safety' }))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(updateBorrowerMock).toHaveBeenCalledWith(22, {
      display_name: 'Ada Lovelace',
      certification_ids: [1, 2],
    })
    expect(await screen.findByText('Your changes have been saved successfully.')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: 'ECE Safety' }).getAttribute('aria-pressed'),
    ).toBe('true')
    expect(
      (screen.getByRole('button', { name: 'Save Changes' }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  it('removes a certification through the same save', async () => {
    const updated = { ...details, certifications: [] }
    updateBorrowerMock.mockImplementation(async () => {
      fetchBorrowerDetailsMock.mockResolvedValue(updated)
      return updated
    })
    const user = await openAda()

    await user.click(await screen.findByRole('button', { name: 'WHMIS' }))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(updateBorrowerMock).toHaveBeenCalledWith(22, {
      display_name: 'Ada Lovelace',
      certification_ids: [],
    })
    expect(
      (await screen.findByRole('button', { name: 'WHMIS' })).getAttribute('aria-pressed'),
    ).toBe('false')
  })

  it('shows a retryable error when the catalog cannot be loaded', async () => {
    fetchCertificationsMock.mockRejectedValueOnce(new Error('Certification lookup failed (500).'))
    const user = await openAda()

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Certification lookup failed (500).',
    )
    await user.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByRole('button', { name: 'ECE Safety' })).toBeTruthy()
    expect(fetchCertificationsMock).toHaveBeenCalledTimes(2)
  })

  it('offers certifications when adding a borrower and sends the chosen ones', async () => {
    createBorrowerMock.mockResolvedValue({
      borrower_id: 99,
      unb_id: '3519271',
      first_name: 'Kobi',
      last_name: 'Mensah',
    })
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <BorrowersPage />
      </MemoryRouter>,
    )

    await user.click(screen.getByRole('button', { name: /add borrower/i }))
    await user.type(await screen.findByLabelText(/unb id \*/i), '3519271')
    await user.type(screen.getByLabelText(/borrower name \*/i), 'Kobi Mensah')
    await user.click(await screen.findByRole('button', { name: 'ECE Safety' }))
    await user.click(screen.getByRole('button', { name: /^save$/i }))

    expect(createBorrowerMock).toHaveBeenCalledWith({
      unb_id: '3519271',
      display_name: 'Kobi Mensah',
      certification_ids: [2],
    })
  })
})
