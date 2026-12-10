// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { MemoryRouter } from 'react-router'
import { apiBaseUrl } from '../api'
import type { AssetRecord } from '../features/assets/api'
import AssetsPage from '../pages/AssetsPage'
import { withAuth } from './authTestUtils'

const tools = { category_id: 1, name: 'Tools' }
const drills = { type_id: 1, name: 'Drills', description: '', category: tools }

let db: AssetRecord[] = []
let requested: URLSearchParams[] = []
// The Asset ID the mocked API generates for the next created asset.
let nextGeneratedId = ''

const makeAsset = (id: number): AssetRecord => ({
  asset_id: id,
  asset_identifier: `A-${String(id).padStart(3, '0')}`,
  name: `Asset ${id}`,
  serial_number: '',
  acquisition_date: null,
  status: 'Available',
  equipment_type: drills,
})

// Behaves like the backend: applies search and filters before paging by asset_id.
const server = setupServer(
  http.get(`${apiBaseUrl}/assets/`, ({ request }) => {
    const params = new URL(request.url).searchParams
    requested.push(params)
    const page = Number(params.get('page') ?? '1')
    const search = params.get('search')?.toLowerCase() ?? ''
    const categoryId = params.get('category_id')
    const equipmentTypeId = params.get('equipment_type_id')
    const status = params.get('status')
    const excludeRetired = params.get('exclude_retired') === 'true'
    const matches = db
      .filter((asset) =>
        `${asset.asset_identifier} ${asset.name}`.toLowerCase().includes(search),
      )
      .filter((asset) => !categoryId || String(asset.equipment_type.category.category_id) === categoryId)
      .filter((asset) => !equipmentTypeId || String(asset.equipment_type.type_id) === equipmentTypeId)
      .filter((asset) => !status || asset.status === status)
      .filter((asset) => !excludeRetired || asset.status !== 'Retired')
      .sort((a, b) => a.asset_id - b.asset_id)
    return HttpResponse.json({
      count: matches.length,
      next: null,
      previous: null,
      results: matches.slice((page - 1) * 20, page * 20),
    })
  }),
  http.patch(`${apiBaseUrl}/assets/:assetId/`, async ({ params, request }) => {
    const asset = db.find((candidate) => candidate.asset_id === Number(params.assetId))
    if (!asset) return HttpResponse.json({ detail: 'Asset not found.' }, { status: 404 })
    const changes = (await request.json()) as Partial<
      Pick<AssetRecord, 'name' | 'serial_number' | 'acquisition_date'>
    >
    Object.assign(asset, changes)
    return HttpResponse.json(asset)
  }),
  http.post(`${apiBaseUrl}/assets/:assetId/retire/`, ({ params }) => {
    const asset = db.find((candidate) => candidate.asset_id === Number(params.assetId))
    if (!asset) return HttpResponse.json({ detail: 'Asset not found.' }, { status: 404 })
    asset.status = 'Retired'
    return HttpResponse.json(asset)
  }),
  http.post(`${apiBaseUrl}/assets/`, async ({ request }) => {
    const body = (await request.json()) as { name: string }
    const created = { ...makeAsset(db.length + 1), ...body, asset_identifier: nextGeneratedId }
    db.push(created)
    return HttpResponse.json(created, { status: 201 })
  }),
  http.get(`${apiBaseUrl}/maintenance-records/`, () =>
    HttpResponse.json({ count: 0, next: null, previous: null, results: [] }),
  ),
  http.get(`${apiBaseUrl}/categories/`, () => HttpResponse.json([tools])),
  http.get(`${apiBaseUrl}/equipment-types/`, () =>
    HttpResponse.json([{ ...drills, category_id: 1 }]),
  ),
  http.get(`${apiBaseUrl}/certifications/`, () => HttpResponse.json([])),
)

function renderAssetsPage(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>{withAuth(<AssetsPage />)}</MemoryRouter>,
  )
}

async function addAsset(user: ReturnType<typeof userEvent.setup>, identifier: string, name: string) {
  nextGeneratedId = identifier
  await user.click(screen.getByRole('button', { name: 'Add Asset' }))
  await user.type(screen.getByLabelText(/Asset name/i), name)
  await user.selectOptions(await screen.findByLabelText(/Category/), '1')
  await user.selectOptions(await screen.findByLabelText(/Equipment type/), '1')
  await user.click(screen.getByRole('button', { name: 'Save Asset' }))
  await screen.findByText(`Asset ${identifier} was added successfully.`)
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  db = Array.from({ length: 25 }, (_, index) => makeAsset(index + 1))
  requested = []
})
afterEach(() => {
  cleanup()
  server.resetHandlers()
})
afterAll(() => server.close())

describe('Assets page after creating an asset', () => {
  it('keeps the new asset visible on page 1, even though the API lists it last', async () => {
    const user = userEvent.setup()
    renderAssetsPage()
    await screen.findByText('Page 1 of 2')

    await addAsset(user, 'EMS-000001', 'Brand new asset')

    expect(screen.getByText('Brand new asset')).toBeTruthy()
    expect(screen.getByText('Showing 1–20 of 26 assets')).toBeTruthy()
    expect(screen.getByText('Page 1 of 2')).toBeTruthy()
  })

  it('keeps the new asset visible from page 2 without jumping to page 1', async () => {
    const user = userEvent.setup()
    renderAssetsPage()
    await screen.findByText('Page 1 of 2')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText('Page 2 of 2')

    await addAsset(user, 'EMS-000002', 'Second new asset')

    expect(screen.getByText('Second new asset')).toBeTruthy()
    expect(screen.getByText('Page 2 of 2')).toBeTruthy()
  })

  it('keeps the search and filters the user had applied', async () => {
    const user = userEvent.setup()
    renderAssetsPage()
    await screen.findByText('Page 1 of 2')
    await user.type(screen.getByRole('searchbox'), 'Asset 1{Enter}')
    await screen.findByText('Showing 1–11 of 11 assets')
    await user.click(screen.getByRole('button', { name: /Filters/ }))
    await user.selectOptions(screen.getByLabelText('Category'), '1')
    await user.click(screen.getByRole('button', { name: 'Apply filters' }))
    await waitFor(() => expect(requested.at(-1)?.get('category_id')).toBe('1'))

    await addAsset(user, 'EMS-000003', 'Asset 100')

    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('Asset 1')
    expect(screen.getByRole('button', { name: /Filters/ }).textContent).toContain('1')
    expect(screen.getByText('Asset 100')).toBeTruthy()
  })

  it('opens the new asset from the success message', async () => {
    const user = userEvent.setup()
    renderAssetsPage()
    await screen.findByText('Page 1 of 2')
    await addAsset(user, 'EMS-000004', 'Viewable asset')

    await user.click(screen.getByRole('button', { name: 'View asset' }))

    expect(
      screen.getByRole('button', { name: 'View details for asset EMS-000004' }).closest('tr')?.className,
    ).toContain('row-selected')
  })

  it('shows the new asset in its group in the Category view', async () => {
    const user = userEvent.setup()
    renderAssetsPage()
    await screen.findByText('Page 1 of 2')
    await user.selectOptions(screen.getByLabelText('View by'), 'category')
    await screen.findByText('Showing 25 assets in 1 category')

    await addAsset(user, 'EMS-000005', 'Grouped new asset')

    expect(await screen.findByText('Showing 26 assets in 1 category')).toBeTruthy()
    expect(screen.getByText('Grouped new asset')).toBeTruthy()
  })
})

describe('Assets page keyboard access', () => {
  it('closes Add Asset with Escape from anywhere and returns focus to the button', async () => {
    const user = userEvent.setup()
    renderAssetsPage()
    await screen.findByText('Page 1 of 2')
    const addButton = screen.getByRole('button', { name: 'Add Asset' })
    await user.click(addButton)
    expect(screen.getByRole('dialog', { name: 'Add Asset' })).toBeTruthy()

    ;(document.activeElement as HTMLElement | null)?.blur()
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('dialog', { name: 'Add Asset' })).toBeNull()
    expect(document.activeElement).toBe(addButton)
  })

  it('keeps Tab inside the Add Asset dialog', async () => {
    const user = userEvent.setup()
    renderAssetsPage()
    await screen.findByText('Page 1 of 2')
    await user.click(screen.getByRole('button', { name: 'Add Asset' }))
    const dialog = screen.getByRole('dialog', { name: 'Add Asset' })

    for (let press = 0; press < 15; press += 1) {
      await user.tab()
      expect(dialog.contains(document.activeElement)).toBe(true)
    }
  })

  it('focuses the Filters panel and closes it with Escape or an outside click', async () => {
    const user = userEvent.setup()
    renderAssetsPage()
    await screen.findByText('Page 1 of 2')
    const trigger = screen.getByRole('button', { name: /Filters/ })

    await user.click(trigger)
    expect(document.activeElement).toBe(screen.getByLabelText('Category'))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Filter assets' })).toBeNull()
    expect(document.activeElement).toBe(trigger)

    await user.click(trigger)
    await user.click(screen.getByRole('heading', { name: 'Assets' }))
    expect(screen.queryByRole('dialog', { name: 'Filter assets' })).toBeNull()
  })
})

describe('Assets page retry', () => {
  it('retries with the applied filters', async () => {
    const user = userEvent.setup()
    renderAssetsPage()
    await screen.findByText('Page 1 of 2')
    await user.click(screen.getByRole('button', { name: /Filters/ }))
    await user.selectOptions(screen.getByLabelText('Category'), '1')
    let failNext = true
    server.use(http.get(`${apiBaseUrl}/assets/`, ({ request }) => {
      if (!failNext) return undefined
      failNext = false
      requested.push(new URL(request.url).searchParams)
      return HttpResponse.json({ detail: 'Try later.' }, { status: 503 })
    }))
    await user.click(screen.getByRole('button', { name: 'Apply filters' }))
    await screen.findByText('Try later.')

    await user.click(screen.getByRole('button', { name: 'Try again' }))

    await screen.findByText('Page 1 of 2')
    expect(requested.at(-1)?.get('category_id')).toBe('1')
  })
})

describe('Assets page status filter', () => {
  it('filters by status and counts it as an active filter', async () => {
    const user = userEvent.setup()
    renderAssetsPage()
    await screen.findByText('Page 1 of 2')

    await user.click(screen.getByRole('button', { name: /Filters/ }))
    await user.selectOptions(screen.getByLabelText('Status'), 'Retired')
    await user.click(screen.getByRole('button', { name: 'Apply filters' }))

    await waitFor(() => expect(requested.at(-1)?.get('status')).toBe('Retired'))
    expect(screen.getByRole('button', { name: /Filters/ }).textContent).toContain('1')

    await user.click(screen.getByRole('button', { name: /Filters/ }))
    expect((screen.getByLabelText('Status') as HTMLSelectElement).value).toBe('Retired')
    await user.click(screen.getByRole('button', { name: 'Reset' }))

    await waitFor(() => expect(requested.at(-1)?.has('status')).toBe(false))
    expect(screen.getByRole('button', { name: /Filters/ }).textContent).toContain('All')
  })

  it('lists every status in the filter', async () => {
    const user = userEvent.setup()
    renderAssetsPage()
    await screen.findByText('Page 1 of 2')
    await user.click(screen.getByRole('button', { name: /Filters/ }))

    const options = Array.from((screen.getByLabelText('Status') as HTMLSelectElement).options)
    expect(options.map((option) => [option.value, option.textContent])).toEqual([
      ['', 'All statuses'],
      ['Available', 'Available'],
      ['On_Loan', 'On Loan'],
      ['Under_Maintenance', 'Under Maintenance'],
      ['Retired', 'Retired'],
    ])
  })
})

describe('Assets page retired filter', () => {
  it('shows all non-retired statuses from the dashboard link and can reset the filter', async () => {
    const user = userEvent.setup()
    db = [
      makeAsset(1),
      { ...makeAsset(2), status: 'On_Loan' },
      { ...makeAsset(3), status: 'Under_Maintenance' },
      { ...makeAsset(4), status: 'Retired' },
    ]
    renderAssetsPage('/assets?exclude_retired=true')

    await screen.findByText('Showing 1–3 of 3 assets')
    expect(requested.at(-1)?.get('exclude_retired')).toBe('true')
    expect(screen.getByText('Asset 1')).toBeTruthy()
    expect(screen.getByText('Asset 2')).toBeTruthy()
    expect(screen.getByText('Asset 3')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'View details for asset A-004' })).toBeNull()

    await user.click(screen.getByRole('button', { name: /Filters/ }))
    expect(
      (screen.getByRole('checkbox', { name: 'Exclude retired assets' }) as HTMLInputElement).checked,
    ).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Reset' }))

    await screen.findByText('Showing 1–4 of 4 assets')
    expect(requested.at(-1)?.has('exclude_retired')).toBe(false)
    expect(screen.getByRole('button', { name: 'View details for asset A-004' })).toBeTruthy()
  })
})

describe('Assets page refreshes updated records against the active query', () => {
  it('removes a retired asset from Available results', async () => {
    const user = userEvent.setup()
    db = [makeAsset(1)]
    renderAssetsPage()
    await screen.findByText('Page 1 of 1')

    await user.click(screen.getByRole('button', { name: /Filters/ }))
    await user.selectOptions(screen.getByLabelText('Status'), 'Available')
    await user.click(screen.getByRole('button', { name: 'Apply filters' }))
    await waitFor(() => expect(requested.at(-1)?.get('status')).toBe('Available'))

    await user.click(screen.getByRole('button', { name: 'View details for asset A-001' }))
    await user.click(screen.getByRole('button', { name: 'Retire Asset' }))
    await user.click(screen.getByRole('button', { name: 'Confirm retire' }))

    expect(await screen.findByText('No assets match the current search and filters.')).toBeTruthy()
    expect(db[0].status).toBe('Retired')
    expect(requested.at(-1)?.get('status')).toBe('Available')
    expect(screen.queryByRole('button', { name: 'View details for asset A-001' })).toBeNull()
  })

  it('removes a renamed asset from search results matching its old name', async () => {
    const user = userEvent.setup()
    db = [makeAsset(1)]
    renderAssetsPage()
    await screen.findByText('Page 1 of 1')
    await user.type(screen.getByRole('searchbox'), 'Asset 1{Enter}')
    await screen.findByText('Showing 1–1 of 1 assets')

    await user.click(screen.getByRole('button', { name: 'View details for asset A-001' }))
    await user.clear(screen.getByLabelText(/Asset Name/i))
    await user.type(screen.getByLabelText(/Asset Name/i), 'Renamed asset')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(await screen.findByText('No assets match the current search and filters.')).toBeTruthy()
    expect(db[0].name).toBe('Renamed asset')
    expect(requested.at(-1)?.get('search')).toBe('Asset 1')
    expect(screen.queryByRole('button', { name: 'View details for asset A-001' })).toBeNull()
  })
})
