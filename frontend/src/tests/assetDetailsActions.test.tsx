// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { MemoryRouter } from 'react-router'
import { apiBaseUrl } from '../api'
import * as assetsApi from '../features/assets/api'
import type { AssetRecord } from '../features/assets/api'
import AssetDetails from '../features/assets/components/AssetDetails'
import type { AuthState } from '../features/auth/AuthContext'
import * as maintenanceApi from '../features/maintenance/api'
import { technicianAuth, withAuth } from './authTestUtils'

function makeAsset(overrides: Partial<AssetRecord> = {}): AssetRecord {
  return {
    asset_id: 1,
    asset_identifier: 'EMS-000001',
    name: 'Rigol DS1054Z',
    serial_number: '',
    acquisition_date: '2022-09-01',
    status: 'Available',
    equipment_type: {
      type_id: 3,
      name: 'Oscilloscope',
      description: '',
      category: { category_id: 2, name: 'Test & Measurement' },
    },
    ...overrides,
  }
}

const facultyAuth: AuthState = {
  ...technicianAuth,
  user: { ...technicianAuth.user!, role: 'FACULTY', role_label: 'Faculty' },
}

function renderDetails(asset = makeAsset(), auth: AuthState = technicianAuth) {
  const onAssetUpdated = vi.fn()
  const onClose = vi.fn()
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      {withAuth(<AssetDetails asset={asset} onAssetUpdated={onAssetUpdated} onClose={onClose} />, auth)}
    </MemoryRouter>,
  )
  return { user, onAssetUpdated, onClose }
}

const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement

const borrower = { borrower_id: 5, first_name: 'Ada', last_name: 'Lovelace', unb_id: 'UNB-005' }
// Only the checkout test uses the network; everything else is spied on directly.
const server = setupServer()
beforeAll(() => server.listen({ onUnhandledRequest: 'bypass' }))
afterAll(() => server.close())

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  vi.spyOn(maintenanceApi, 'fetchAssetMaintenanceHistory').mockResolvedValue([])
})

afterEach(() => {
  cleanup()
  server.resetHandlers()
  vi.restoreAllMocks()
})

describe('Asset Details actions', () => {
  it('links to the lending history filtered to this asset', () => {
    renderDetails()

    const link = screen.getByRole('link', { name: /View Lending History/ })
    expect(link.getAttribute('href')).toBe('/loans?search=EMS-000001')
  })

  it('has no placeholder actions apart from Archive', () => {
    renderDetails()

    expect(screen.queryByRole('button', { name: /View Maintenance History/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /View Lending History/ })).toBeNull()
    expect(document.querySelectorAll('[title*="future sprint"]')).toHaveLength(1)
    expect(button('Archive Asset').disabled).toBe(true)
  })

  it('checks out the asset with it already selected, then refreshes it', async () => {
    const asset = makeAsset()
    const onLoan = makeAsset({ status: 'On_Loan' })
    let checkoutBody: unknown
    server.use(
      http.get(`${apiBaseUrl}/assets/`, () =>
        HttpResponse.json({ count: 1, next: null, previous: null, results: [asset] })),
      http.get(`${apiBaseUrl}/assets/1/`, () => HttpResponse.json(onLoan)),
      http.get(`${apiBaseUrl}/borrowers/`, () =>
        HttpResponse.json({ count: 1, next: null, previous: null, results: [borrower] })),
      http.get(`${apiBaseUrl}/borrowers/5/`, () => HttpResponse.json({
        ...borrower, negligent_damage_flag: false, unresolved_damage_flag_count: 0,
        damage_warning_level: 'no_warning', damage_eligible: true,
      })),
      http.get(`${apiBaseUrl}/loans/`, () => HttpResponse.json([])),
      http.post(`${apiBaseUrl}/loans/`, async ({ request }) => {
        checkoutBody = await request.json()
        return HttpResponse.json({ loan_id: 20, asset_id: 1 }, { status: 201 })
      }),
    )
    const { user, onAssetUpdated } = renderDetails(asset)

    await user.click(button('Check Out Asset'))

    const checkout = await screen.findByRole('dialog', { name: 'New Loan' })
    const select = within(checkout).getByLabelText('Asset *') as HTMLSelectElement
    await waitFor(() => expect(select.value).toBe('1'))
    await user.click(within(checkout).getByRole('combobox', { name: 'Borrower *' }))
    await user.click(await within(checkout).findByRole('option', { name: /Ada Lovelace/ }))
    await within(checkout).findByText('Eligible')
    fireEvent.change(within(checkout).getByLabelText('Expected Return Date *'), { target: { value: '2030-01-01' } })
    await user.click(within(checkout).getByRole('button', { name: 'Confirm Checkout' }))

    await waitFor(() => expect(onAssetUpdated).toHaveBeenCalledWith(onLoan))
    expect(checkoutBody).toEqual({ asset_id: 1, borrower_id: 5, expected_return_date: '2030-01-01' })
    expect(screen.queryByRole('dialog', { name: 'New Loan' })).toBeNull()
    expect((await screen.findByText('EMS-000001 was checked out.')).getAttribute('role')).toBe('status')
  })

  it('starts maintenance with the asset already selected', async () => {
    vi.spyOn(maintenanceApi, 'fetchMaintenanceTechnicians').mockResolvedValue([
      { id: 7, username: 'tech', first_name: 'Tess', last_name: 'Tech' },
    ])
    const create = vi.spyOn(maintenanceApi, 'createMaintenanceRecord').mockResolvedValue(
      {} as Awaited<ReturnType<typeof maintenanceApi.createMaintenanceRecord>>,
    )
    const refreshed = makeAsset({ status: 'Under_Maintenance' })
    vi.spyOn(assetsApi, 'fetchAsset').mockResolvedValue(refreshed)
    const { user, onAssetUpdated } = renderDetails()

    await user.click(button('Start Maintenance'))

    const dialog = await screen.findByRole('dialog', { name: 'New Maintenance' })
    expect(within(dialog).getByText('EMS-000001 · Rigol DS1054Z')).toBeTruthy()
    expect(within(dialog).queryByText(/returned as damaged/)).toBeNull()
    const technician = await within(dialog).findByLabelText(/Responsible Technician/)
    await waitFor(() => expect((technician as HTMLSelectElement).options).toHaveLength(2))
    await user.selectOptions(technician, '7')
    await user.click(within(dialog).getByRole('button', { name: 'Save Maintenance' }))

    await waitFor(() => expect(onAssetUpdated).toHaveBeenCalledWith(refreshed))
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ asset_id: 1, technician_id: 7 }))
    expect(screen.queryByRole('dialog', { name: 'New Maintenance' })).toBeNull()
    expect(screen.getByText('Maintenance started for EMS-000001.').getAttribute('role')).toBe('status')
  })

  it.each(['On_Loan', 'Under_Maintenance', 'Retired'] as const)(
    'only offers checkout and maintenance for Available assets (%s)',
    (status) => {
      renderDetails(makeAsset({ status }))

      expect(button('Check Out Asset').disabled).toBe(true)
      expect(button('Start Maintenance').disabled).toBe(true)
      expect(button('Check Out Asset').title).toBe('Only Available assets can be checked out.')
      expect(button('Start Maintenance').title).toBe('Only Available assets can start maintenance.')
    },
  )

  it('hides staff actions from Faculty', () => {
    renderDetails(makeAsset(), facultyAuth)

    expect(screen.queryByRole('button', { name: 'Check Out Asset' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Start Maintenance' })).toBeNull()
    expect(screen.queryByRole('link', { name: /View Lending History/ })).toBeNull()
  })

  it('keeps Asset Details open when Escape closes an open form', async () => {
    vi.spyOn(maintenanceApi, 'fetchMaintenanceTechnicians').mockResolvedValue([])
    const { user, onClose } = renderDetails()
    await user.click(button('Start Maintenance'))
    await screen.findByRole('dialog', { name: 'New Maintenance' })

    const details = document.getElementById('asset-details')!
    details.dispatchEvent(new Event('cancel', { cancelable: true }))

    expect(onClose).not.toHaveBeenCalled()
  })
})
