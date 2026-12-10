// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { MemoryRouter } from 'react-router'
import { apiBaseUrl } from '../api'
import AssetsPage from '../pages/AssetsPage'
import { technicianAuth, withAuth } from './authTestUtils'

interface TestCategory {
  category_id: number
  name: string
  is_deleted: boolean
}

interface TestEquipmentType {
  type_id: number
  name: string
  description: string
  is_deleted: boolean
  category_id: number
  category: { category_id: number; name: string }
}

let categories: TestCategory[] = []
let equipmentTypes: TestEquipmentType[] = []
let lifecycleRequests: { path: string; csrf: string | null }[] = []
let assetListRequests = 0
let activeAssetCount = 0

function categoryResponse(category: TestCategory) {
  return {
    ...category,
    equipment_type_count: equipmentTypes.filter(
      (type) => type.category_id === category.category_id && !type.is_deleted,
    ).length,
  }
}

function equipmentTypeResponse(type: TestEquipmentType) {
  return {
    ...type,
    active_asset_count: activeAssetCount,
  }
}

const server = setupServer(
  http.get(`${apiBaseUrl}/assets/`, () => {
    assetListRequests += 1
    return HttpResponse.json({ count: 0, next: null, previous: null, results: [] })
  }),
  http.get(`${apiBaseUrl}/categories/`, () =>
    HttpResponse.json(categories.filter((category) => !category.is_deleted)),
  ),
  http.get(`${apiBaseUrl}/categories/summary/`, ({ request }) => {
    const params = new URL(request.url).searchParams
    const deleted = params.get('deleted')
    const search = params.get('search')?.toLowerCase() ?? ''
    return HttpResponse.json(
      categories
        .filter((category) =>
          deleted === 'all'
            || (deleted === 'true' ? category.is_deleted : !category.is_deleted),
        )
        .filter((category) => category.name.toLowerCase().includes(search))
        .map(categoryResponse),
    )
  }),
  http.get(`${apiBaseUrl}/categories/:categoryId/equipment-types/`, ({ request, params }) => {
    const deleted = new URL(request.url).searchParams.get('deleted')
    const categoryId = Number(params.categoryId)
    return HttpResponse.json(
      equipmentTypes
        .filter((type) => type.category_id === categoryId)
        .filter((type) =>
          deleted === 'all'
            || (deleted === 'true' ? type.is_deleted : !type.is_deleted),
        )
        .map(equipmentTypeResponse),
    )
  }),
  http.get(`${apiBaseUrl}/equipment-types/`, () =>
    HttpResponse.json(equipmentTypes.filter((type) => !type.is_deleted).map(equipmentTypeResponse)),
  ),
  http.get(`${apiBaseUrl}/certifications/`, () => HttpResponse.json([])),
  http.post(`${apiBaseUrl}/categories/:categoryId/archive/`, ({ request, params }) => {
    lifecycleRequests.push({ path: `/categories/${params.categoryId}/archive/`, csrf: request.headers.get('X-CSRFToken') })
    const category = categories.find((item) => item.category_id === Number(params.categoryId))!
    category.is_deleted = true
    return HttpResponse.json(categoryResponse(category))
  }),
  http.post(`${apiBaseUrl}/categories/:categoryId/restore/`, ({ request, params }) => {
    lifecycleRequests.push({ path: `/categories/${params.categoryId}/restore/`, csrf: request.headers.get('X-CSRFToken') })
    const category = categories.find((item) => item.category_id === Number(params.categoryId))!
    category.is_deleted = false
    return HttpResponse.json(categoryResponse(category))
  }),
  http.post(`${apiBaseUrl}/equipment-types/:typeId/archive/`, ({ request, params }) => {
    lifecycleRequests.push({ path: `/equipment-types/${params.typeId}/archive/`, csrf: request.headers.get('X-CSRFToken') })
    const type = equipmentTypes.find((item) => item.type_id === Number(params.typeId))!
    type.is_deleted = true
    return HttpResponse.json(equipmentTypeResponse(type))
  }),
  http.post(`${apiBaseUrl}/equipment-types/:typeId/restore/`, ({ request, params }) => {
    lifecycleRequests.push({ path: `/equipment-types/${params.typeId}/restore/`, csrf: request.headers.get('X-CSRFToken') })
    const type = equipmentTypes.find((item) => item.type_id === Number(params.typeId))!
    type.is_deleted = false
    return HttpResponse.json(equipmentTypeResponse(type))
  }),
)

function renderAssetsPage(role: 'TECHNICIAN' | 'FACULTY' = 'TECHNICIAN') {
  const auth = {
    ...technicianAuth,
    user: technicianAuth.user ? { ...technicianAuth.user, role } : null,
  }
  return render(<MemoryRouter>{withAuth(<AssetsPage />, auth)}</MemoryRouter>)
}

async function openTaxonomyManager(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByText('No active assets are available.')
  await user.click(screen.getByRole('button', { name: 'Manage Categories & Types' }))
  return screen.findByRole('dialog', { name: 'Manage Categories & Types' })
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
beforeEach(() => {
  const tools = { category_id: 1, name: 'Tools' }
  categories = [{ ...tools, is_deleted: false }]
  equipmentTypes = [{
    type_id: 2,
    name: 'Saws',
    description: '',
    is_deleted: false,
    category_id: tools.category_id,
    category: tools,
  }]
  lifecycleRequests = []
  assetListRequests = 0
  activeAssetCount = 0
  document.cookie = 'csrftoken=test-token'
})
afterEach(() => {
  cleanup()
  server.resetHandlers()
})
afterAll(() => server.close())

describe('taxonomy lifecycle from Assets', () => {
  it('archives and restores a category only after confirmation, refreshing Assets', async () => {
    equipmentTypes = []
    const user = userEvent.setup()
    renderAssetsPage()
    const manager = await openTaxonomyManager(user)

    await user.click(within(manager).getByRole('button', { name: 'Archive Tools' }))
    const confirmation = await screen.findByRole('alertdialog')
    expect(lifecycleRequests).toHaveLength(0)
    await user.click(within(confirmation).getByRole('button', { name: 'Confirm archive' }))

    expect(await screen.findByText('Tools was archived.')).toBeTruthy()
    expect(lifecycleRequests).toEqual([
      { path: '/categories/1/archive/', csrf: 'test-token' },
    ])
    await user.click(within(manager).getByRole('checkbox', { name: 'Include Archived' }))
    await user.click(within(manager).getByRole('button', { name: 'Restore Tools' }))
    const restoreConfirmation = await screen.findByRole('alertdialog')
    await user.click(within(restoreConfirmation).getByRole('button', { name: 'Confirm restore' }))

    expect(await screen.findByText('Tools was restored.')).toBeTruthy()
    expect(lifecycleRequests.at(-1)).toEqual({
      path: '/categories/1/restore/',
      csrf: 'test-token',
    })
    await waitFor(() => expect(assetListRequests).toBeGreaterThanOrEqual(3))
  })

  it('traps confirmation focus and returns focus to the lifecycle action on Escape', async () => {
    equipmentTypes = []
    const user = userEvent.setup()
    renderAssetsPage()
    const manager = await openTaxonomyManager(user)
    const archiveButton = within(manager).getByRole('button', { name: 'Archive Tools' })

    await user.click(archiveButton)
    const confirmation = await screen.findByRole('alertdialog')
    const cancelButton = within(confirmation).getByRole('button', { name: 'Cancel' })
    const confirmButton = within(confirmation).getByRole('button', { name: 'Confirm archive' })
    expect(document.activeElement).toBe(cancelButton)

    await user.tab()
    expect(document.activeElement).toBe(confirmButton)
    await user.tab()
    expect(document.activeElement).toBe(cancelButton)
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('alertdialog')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(archiveButton))
    expect(lifecycleRequests).toHaveLength(0)
  })

  it('archives equipment types before their category and enforces active asset blockers', async () => {
    const user = userEvent.setup()
    renderAssetsPage()
    const manager = await openTaxonomyManager(user)

    await user.click(within(manager).getByRole('button', { name: 'Tools' }))
    const typeDialog = await screen.findByRole('dialog', { name: 'Tools' })
    const blockedArchive = within(typeDialog).getByRole('button', { name: 'Archive Saws' })
    expect((blockedArchive as HTMLButtonElement).disabled).toBe(false)

    await user.click(blockedArchive)
    const confirmation = await screen.findByRole('alertdialog')
    await user.click(within(confirmation).getByRole('button', { name: 'Confirm archive' }))
    expect(await screen.findByText('Saws was archived.')).toBeTruthy()
    expect(lifecycleRequests[0].path).toBe('/equipment-types/2/archive/')

    await user.click(within(typeDialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => {
      expect((screen.getByRole('button', { name: 'Archive Tools' }) as HTMLButtonElement).disabled).toBe(false)
    })
    await user.click(screen.getByRole('button', { name: 'Archive Tools' }))
    const categoryConfirmation = await screen.findByRole('alertdialog')
    await user.click(within(categoryConfirmation).getByRole('button', { name: 'Confirm archive' }))

    expect(await screen.findByText('Tools was archived.')).toBeTruthy()
    expect(lifecycleRequests.map(({ path }) => path)).toEqual([
      '/equipment-types/2/archive/',
      '/categories/1/archive/',
    ])
  })

  it('disables equipment type archive while active assets remain', async () => {
    activeAssetCount = 1
    const user = userEvent.setup()
    renderAssetsPage()
    const manager = await openTaxonomyManager(user)
    await user.click(within(manager).getByRole('button', { name: 'Tools' }))
    const typeDialog = await screen.findByRole('dialog', { name: 'Tools' })

    expect((within(typeDialog).getByRole('button', { name: 'Archive Saws' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(typeDialog).getByText(/Archive each active asset first/)).toBeTruthy()
    expect(lifecycleRequests).toHaveLength(0)
  })

  it('requires restoring the category before its archived type, without cascading restore', async () => {
    categories[0].is_deleted = true
    equipmentTypes[0].is_deleted = true
    const user = userEvent.setup()
    renderAssetsPage()
    const manager = await openTaxonomyManager(user)

    await user.click(within(manager).getByRole('checkbox', { name: 'Include Archived' }))
    await user.click(within(manager).getByRole('button', { name: 'Restore Tools' }))
    const categoryConfirmation = await screen.findByRole('alertdialog')
    await user.click(within(categoryConfirmation).getByRole('button', { name: 'Confirm restore' }))
    expect(await screen.findByText('Tools was restored.')).toBeTruthy()
    expect(equipmentTypes[0].is_deleted).toBe(true)

    await user.click(within(manager).getByRole('button', { name: 'Tools' }))
    const typeDialog = await screen.findByRole('dialog', { name: 'Tools' })
    const restoreType = within(typeDialog).getByRole('button', { name: 'Restore Saws' })
    expect((restoreType as HTMLButtonElement).disabled).toBe(false)
    await user.click(restoreType)
    const typeConfirmation = await screen.findByRole('alertdialog')
    await user.click(within(typeConfirmation).getByRole('button', { name: 'Confirm restore' }))

    expect(await screen.findByText('Saws was restored.')).toBeTruthy()
    expect(lifecycleRequests.map(({ path }) => path)).toEqual([
      '/categories/1/restore/',
      '/equipment-types/2/restore/',
    ])
  })

  it('does not expose taxonomy management to Faculty', async () => {
    renderAssetsPage('FACULTY')
    await screen.findByText('No active assets are available.')
    expect(screen.queryByRole('button', { name: 'Manage Categories & Types' })).toBeNull()
  })
})
