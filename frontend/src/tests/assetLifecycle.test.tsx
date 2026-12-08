// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as assetsApi from '../features/assets/api'
import { AssetLookupError, type AssetRecord } from '../features/assets/api'
import AssetDetails from '../features/assets/components/AssetDetails'
import * as maintenanceApi from '../features/maintenance/api'
import { technicianAuth, withAuth } from './authTestUtils'
import { MemoryRouter } from 'react-router'
import type { ReactNode } from 'react'

const withRouterAuth = (...args: Parameters<typeof withAuth>): ReactNode => (
  <MemoryRouter>{withAuth(...args)}</MemoryRouter>
)
import type { AuthState } from '../features/auth/AuthContext'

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
      description: 'Digital storage oscilloscope',
      category: { category_id: 2, name: 'Test & Measurement' },
    },
    ...overrides,
  }
}

const facultyAuth: AuthState = {
  ...technicianAuth,
  user: { ...technicianAuth.user!, role: 'FACULTY', role_label: 'Faculty' },
}

function renderDetails(asset: AssetRecord, auth: AuthState = technicianAuth) {
  const onAssetUpdated = vi.fn()
  const user = userEvent.setup()
  render(
    withRouterAuth(
      <AssetDetails asset={asset} onAssetUpdated={onAssetUpdated} onClose={vi.fn()} />,
      auth,
    ),
  )
  return { user, onAssetUpdated }
}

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
  vi.restoreAllMocks()
})

describe('asset retirement and reactivation', () => {
  it('shows Retire Asset for an available asset and confirms before calling', async () => {
    const retired = makeAsset({ status: 'Retired' })
    const retire = vi.spyOn(assetsApi, 'retireAsset').mockResolvedValue(retired)
    const { user, onAssetUpdated } = renderDetails(makeAsset())

    await user.click(screen.getByRole('button', { name: 'Retire Asset' }))

    const confirmation = screen.getByRole('alertdialog', { name: 'Retire this asset?' })
    expect(retire).not.toHaveBeenCalled()

    await user.click(within(confirmation).getByRole('button', { name: 'Confirm retire' }))

    expect(retire).toHaveBeenCalledWith(1)
    expect(onAssetUpdated).toHaveBeenCalledWith(retired)
    expect((await screen.findByRole('status')).textContent).toContain('EMS-000001 was retired.')
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('cancel closes the confirmation without calling the API', async () => {
    const retire = vi.spyOn(assetsApi, 'retireAsset')
    const { user } = renderDetails(makeAsset())

    await user.click(screen.getByRole('button', { name: 'Retire Asset' }))
    const confirmation = screen.getByRole('alertdialog', { name: 'Retire this asset?' })
    await user.click(within(confirmation).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(retire).not.toHaveBeenCalled()
  })

  it('shows Reactivate Asset for a retired asset', async () => {
    const available = makeAsset({ status: 'Available' })
    const reactivate = vi.spyOn(assetsApi, 'reactivateAsset').mockResolvedValue(available)
    const { user, onAssetUpdated } = renderDetails(makeAsset({ status: 'Retired' }))

    expect(screen.queryByRole('button', { name: 'Retire Asset' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Reactivate Asset' }))
    const confirmation = screen.getByRole('alertdialog', { name: 'Reactivate this asset?' })
    await user.click(within(confirmation).getByRole('button', { name: 'Confirm reactivate' }))

    expect(reactivate).toHaveBeenCalledWith(1)
    expect(onAssetUpdated).toHaveBeenCalledWith(available)
    expect((await screen.findByRole('status')).textContent).toContain(
      'EMS-000001 was reactivated and is now Available.',
    )
  })

  it.each(['On_Loan', 'Under_Maintenance'] as const)(
    'disables Retire Asset when the asset is %s',
    (status) => {
      renderDetails(makeAsset({ status }))

      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Retire Asset' }).disabled).toBe(true)
      expect(
        screen.queryByText("Assets on loan or under maintenance can't be retired."),
      ).not.toBeNull()
    },
  )

  it('shows the server error when retirement fails', async () => {
    vi.spyOn(assetsApi, 'retireAsset').mockRejectedValue(
      new AssetLookupError(400, "This asset has an active loan and can't be retired."),
    )
    const { user, onAssetUpdated } = renderDetails(makeAsset())

    await user.click(screen.getByRole('button', { name: 'Retire Asset' }))
    await user.click(screen.getByRole('button', { name: 'Confirm retire' }))

    expect((await screen.findByRole('alert')).textContent).toContain(
      "This asset has an active loan and can't be retired.",
    )
    expect(onAssetUpdated).not.toHaveBeenCalled()
  })

  it('hides lifecycle actions for read-only users', () => {
    renderDetails(makeAsset({ status: 'Retired' }), facultyAuth)

    expect(screen.queryByRole('button', { name: 'Retire Asset' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reactivate Asset' })).toBeNull()
  })
  it('disables Retire Asset while an edit is being saved', async () => {
    vi.spyOn(assetsApi, 'updateAsset').mockReturnValue(new Promise(() => {}))
    const { user } = renderDetails(makeAsset())

    await user.type(screen.getByRole('textbox', { name: 'Asset Name *' }), ' v2')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Retire Asset' }).disabled,
    ).toBe(true)
  })

  it('disables Save Changes while a status change is pending', async () => {
    vi.spyOn(assetsApi, 'retireAsset').mockReturnValue(new Promise(() => {}))
    const { user } = renderDetails(makeAsset())

    await user.type(screen.getByRole('textbox', { name: 'Asset Name *' }), ' v2')
    await user.click(screen.getByRole('button', { name: 'Retire Asset' }))
    await user.click(screen.getByRole('button', { name: 'Confirm retire' }))

    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Save Changes' }).disabled,
    ).toBe(true)
  })

  it('moves focus into the confirmation and back to the action button', async () => {
    const { user } = renderDetails(makeAsset())
    const trigger = screen.getByRole('button', { name: 'Retire Asset' })

    await user.click(trigger)
    const confirmation = screen.getByRole('alertdialog', { name: 'Retire this asset?' })
    expect(document.activeElement).toBe(
      within(confirmation).getByRole('button', { name: 'Cancel' }),
    )

    await user.keyboard('{Enter}')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('returns focus to the action button after a status change finishes', async () => {
    vi.spyOn(assetsApi, 'retireAsset').mockResolvedValue(makeAsset({ status: 'Retired' }))
    const { user } = renderDetails(makeAsset())

    await user.click(screen.getByRole('button', { name: 'Retire Asset' }))
    await user.click(screen.getByRole('button', { name: 'Confirm retire' }))

    await screen.findByRole('status')
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Retire Asset' }),
    )
  })
})
