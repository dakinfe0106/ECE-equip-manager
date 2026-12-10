// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import type { AuthState } from '../features/auth/AuthContext'
import * as assetsApi from '../features/assets/api'
import { AssetLookupError, type AssetRecord } from '../features/assets/api'
import AssetDetails from '../features/assets/components/AssetDetails'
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
    is_deleted: false,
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
    <MemoryRouter>
      {withAuth(
        <AssetDetails
          asset={asset}
          onAssetUpdated={onAssetUpdated}
          onClose={vi.fn()}
        />,
        auth,
      )}
    </MemoryRouter>,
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
  it('confirms retirement before calling the API', async () => {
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

  it('cancels the retirement confirmation without calling the API', async () => {
    const retire = vi.spyOn(assetsApi, 'retireAsset')
    const { user } = renderDetails(makeAsset())

    await user.click(screen.getByRole('button', { name: 'Retire Asset' }))
    const confirmation = screen.getByRole('alertdialog', { name: 'Retire this asset?' })
    await user.click(within(confirmation).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(retire).not.toHaveBeenCalled()
  })

  it('confirms reactivation for a retired asset', async () => {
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

  it('confirms archiving and preserves the operational status', async () => {
    const archived = makeAsset({ is_deleted: true, status: 'Retired' })
    const archive = vi.spyOn(assetsApi, 'archiveAsset').mockResolvedValue(archived)
    const { user, onAssetUpdated } = renderDetails(makeAsset({ status: 'Retired' }))

    await user.click(screen.getByRole('button', { name: 'Archive Asset' }))
    const confirmation = screen.getByRole('alertdialog', { name: 'Archive this asset?' })
    expect(archive).not.toHaveBeenCalled()
    await user.click(within(confirmation).getByRole('button', { name: 'Confirm archive' }))

    expect(archive).toHaveBeenCalledWith(1)
    expect(onAssetUpdated).toHaveBeenCalledWith(archived)
    expect((await screen.findByRole('status')).textContent).toContain(
      'EMS-000001 was archived.',
    )
  })

  it('confirms restoration and retains a retired asset status', async () => {
    const restored = makeAsset({ is_deleted: false, status: 'Retired' })
    const restore = vi.spyOn(assetsApi, 'restoreAsset').mockResolvedValue(restored)
    const { user, onAssetUpdated } = renderDetails(
      makeAsset({ is_deleted: true, status: 'Retired' }),
    )

    expect(screen.getAllByText('Archived').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Retired').length).toBeGreaterThan(0)
    await user.click(screen.getByRole('button', { name: 'Restore Asset' }))
    const confirmation = screen.getByRole('alertdialog', { name: 'Restore this asset?' })
    await user.click(within(confirmation).getByRole('button', { name: 'Confirm restore' }))

    expect(restore).toHaveBeenCalledWith(1)
    expect(onAssetUpdated).toHaveBeenCalledWith(restored)
    expect(restored.status).toBe('Retired')
    expect((await screen.findByRole('status')).textContent).toContain(
      'EMS-000001 was restored.',
    )
  })

  it.each(['On_Loan', 'Under_Maintenance'] as const)(
    'disables retirement and archiving when the asset is %s',
    (status) => {
      renderDetails(makeAsset({ status }))

      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Retire Asset' }).disabled,
      ).toBe(true)
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Archive Asset' }).disabled,
      ).toBe(true)
      expect(screen.getByText(
        'Return the asset or complete its maintenance before retiring or archiving it.',
      )).toBeTruthy()
    },
  )

  it('shows the server error when restoration is blocked by an archived parent', async () => {
    vi.spyOn(assetsApi, 'restoreAsset').mockRejectedValue(
      new AssetLookupError(400, 'Restore the equipment type before restoring this asset.'),
    )
    const { user } = renderDetails(makeAsset({ is_deleted: true, status: 'Retired' }))

    await user.click(screen.getByRole('button', { name: 'Restore Asset' }))
    await user.click(screen.getByRole('button', { name: 'Confirm restore' }))

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Restore the equipment type before restoring this asset.',
    )
  })

  it('disables restoration and explains an archived equipment type', () => {
    const asset = makeAsset({
      is_deleted: true,
      equipment_type: {
        ...makeAsset().equipment_type,
        is_deleted: true,
      },
    })
    renderDetails(asset)

    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Restore Asset' }).disabled,
    ).toBe(true)
    expect(
      screen.getByText('Restore the equipment type before restoring this asset.'),
    ).toBeTruthy()
  })

  it('explains that an archived category must be restored before its asset', () => {
    const equipmentType = makeAsset().equipment_type
    renderDetails(makeAsset({
      is_deleted: true,
      equipment_type: {
        ...equipmentType,
        category: { ...equipmentType.category, is_deleted: true },
      },
    }))

    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Restore Asset' }).disabled,
    ).toBe(true)
    expect(
      screen.getByText('Restore the category before restoring this asset.'),
    ).toBeTruthy()
  })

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
    expect(screen.queryByRole('button', { name: 'Archive Asset' })).toBeNull()
  })

  it('disables retirement while an edit is being saved', async () => {
    vi.spyOn(assetsApi, 'updateAsset').mockReturnValue(new Promise(() => {}))
    const { user } = renderDetails(makeAsset())

    await user.type(screen.getByRole('textbox', { name: 'Asset Name *' }), ' v2')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Retire Asset' }).disabled,
    ).toBe(true)
  })

  it('disables editing while a status change is pending', async () => {
    vi.spyOn(assetsApi, 'retireAsset').mockReturnValue(new Promise(() => {}))
    const { user } = renderDetails(makeAsset())

    await user.type(screen.getByRole('textbox', { name: 'Asset Name *' }), ' v2')
    await user.click(screen.getByRole('button', { name: 'Retire Asset' }))
    await user.click(screen.getByRole('button', { name: 'Confirm retire' }))

    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Save Changes' }).disabled,
    ).toBe(true)
  })

  it('moves focus into and out of the confirmation', async () => {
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
