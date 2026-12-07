// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { MemoryRouter } from 'react-router'
import { apiBaseUrl } from '../api'
import type { AssetRecord } from '../features/assets/api'
import AssetsPage from '../pages/AssetsPage'
import { withAuth } from './authTestUtils'

const category = { category_id: 1, name: 'Tools' }
const equipmentType = {
  type_id: 1,
  name: 'Drills',
  description: '',
  category,
}

const makeAsset = (id: number, overrides: Partial<AssetRecord> = {}): AssetRecord => ({
  asset_id: id,
  asset_identifier: `A-${String(id).padStart(3, '0')}`,
  name: `Asset ${id}`,
  serial_number: `SERIAL-${id}`,
  acquisition_date: null,
  status: 'Available',
  is_deleted: false,
  equipment_type: equipmentType,
  ...overrides,
})

let db: AssetRecord[] = []
let requested: URLSearchParams[] = []

const server = setupServer(
  http.get(`${apiBaseUrl}/assets/`, ({ request }) => {
    const params = new URL(request.url).searchParams
    requested.push(params)
    const matches = db
      .filter((asset) => params.get('deleted') === 'all' || !asset.is_deleted)
      .sort((left, right) => left.asset_id - right.asset_id)
    return HttpResponse.json({
      count: matches.length,
      next: null,
      previous: null,
      results: matches,
    })
  }),
  http.post(`${apiBaseUrl}/assets/:id/archive/`, ({ params }) => {
    const asset = db.find((record) => record.asset_id === Number(params.id))
    if (!asset) return HttpResponse.json({ detail: 'Asset not found.' }, { status: 404 })
    asset.is_deleted = true
    return HttpResponse.json(asset)
  }),
  http.post(`${apiBaseUrl}/assets/:id/restore/`, ({ params }) => {
    const asset = db.find((record) => record.asset_id === Number(params.id))
    if (!asset) return HttpResponse.json({ detail: 'Asset not found.' }, { status: 404 })
    asset.is_deleted = false
    return HttpResponse.json(asset)
  }),
  http.get(`${apiBaseUrl}/categories/`, () => HttpResponse.json([category])),
  http.get(`${apiBaseUrl}/equipment-types/`, () =>
    HttpResponse.json([{ ...equipmentType, category_id: category.category_id }]),
  ),
  http.get(`${apiBaseUrl}/maintenance-records/`, () =>
    HttpResponse.json({ count: 0, next: null, previous: null, results: [] }),
  ),
)

function renderAssetsPage() {
  return render(<MemoryRouter>{withAuth(<AssetsPage />)}</MemoryRouter>)
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  db = [
    makeAsset(1),
    makeAsset(2, { status: 'Retired', is_deleted: true }),
  ]
  requested = []
})
afterEach(() => {
  cleanup()
  server.resetHandlers()
})
afterAll(() => server.close())

describe('asset archive and restore page workflow', () => {
  it('archives an active asset, removes it from the default list, and reports success', async () => {
    const user = userEvent.setup()
    renderAssetsPage()
    await screen.findByText('A-001')

    await user.click(screen.getByRole('button', { name: 'View details for asset A-001' }))
    await user.click(await screen.findByRole('button', { name: 'Archive Asset' }))
    const confirmation = screen.getByRole('alertdialog', { name: 'Archive this asset?' })
    await user.click(within(confirmation).getByRole('button', { name: 'Confirm archive' }))

    expect((await screen.findByRole('status')).textContent).toContain(
      'Asset A-001 was archived.',
    )
    expect(screen.getByText('No active assets are available.')).toBeTruthy()
    expect(requested.at(-1)?.get('deleted')).toBeNull()
    expect(db[0].is_deleted).toBe(true)
    expect(db[0].serial_number).toBe('SERIAL-1')
  })

  it('includes archived assets, restores the existing retired asset, and refreshes the list', async () => {
    const user = userEvent.setup()
    renderAssetsPage()
    await screen.findByText('A-001')
    await user.click(screen.getByRole('checkbox', { name: 'Include Archived' }))

    await user.click(await screen.findByRole('button', { name: 'View details for asset A-002' }))
    expect(await screen.findByRole('button', { name: 'Restore Asset' })).toBeTruthy()
    expect(screen.getAllByText('Archived').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Retired').length).toBeGreaterThan(0)
    await user.click(screen.getByRole('button', { name: 'Restore Asset' }))
    const confirmation = screen.getByRole('alertdialog', { name: 'Restore this asset?' })
    await user.click(within(confirmation).getByRole('button', { name: 'Confirm restore' }))

    expect(await screen.findByText('Asset A-002 was restored.')).toBeTruthy()
    expect(requested.at(-1)?.get('deleted')).toBe('all')
    expect(db[1].is_deleted).toBe(false)
    expect(db[1].status).toBe('Retired')
    expect(screen.queryByText('Archived')).toBeNull()
    expect(screen.getByRole('button', { name: 'View details for asset A-002' })).toBeTruthy()
  })
})
