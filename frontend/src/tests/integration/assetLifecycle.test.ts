import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { apiBaseUrl } from '../../api'
import {
  archiveAsset,
  reactivateAsset,
  restoreAsset,
  retireAsset,
} from '../../features/assets/api'

const asset = {
  asset_id: 7,
  asset_identifier: 'SHOP-007',
  name: 'Oscilloscope',
  serial_number: '',
  acquisition_date: null,
  status: 'Retired' as const,
  is_deleted: false,
  equipment_type: {
    type_id: 1,
    name: 'Scopes',
    description: '',
    category: { category_id: 1, name: 'Test Equipment' },
  },
}

const requests: string[] = []

const server = setupServer(
  http.post(`${apiBaseUrl}/assets/:id/retire/`, ({ params, request }) => {
    requests.push(`${request.method} retire ${params.id}`)
    if (params.id === '8') {
      return HttpResponse.json(
        { status: ["This asset has an active loan and can't be retired."] },
        { status: 400 },
      )
    }
    return HttpResponse.json(asset)
  }),
  http.post(`${apiBaseUrl}/assets/:id/reactivate/`, ({ params, request }) => {
    requests.push(`${request.method} reactivate ${params.id}`)
    return HttpResponse.json({ ...asset, status: 'Available' })
  }),
  http.post(`${apiBaseUrl}/assets/:id/archive/`, ({ params, request }) => {
    requests.push(`${request.method} archive ${params.id}`)
    return HttpResponse.json({ ...asset, is_deleted: true })
  }),
  http.post(`${apiBaseUrl}/assets/:id/restore/`, ({ params, request }) => {
    requests.push(`${request.method} restore ${params.id}`)
    return HttpResponse.json({ ...asset, is_deleted: false })
  }),
)

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  server.resetHandlers()
  requests.length = 0
})
afterAll(() => server.close())

describe('asset lifecycle API', () => {
  it('posts to the retire endpoint and returns the updated asset', async () => {
    const result = await retireAsset(7)

    expect(requests).toEqual(['POST retire 7'])
    expect(result.status).toBe('Retired')
  })

  it('posts to the reactivate endpoint and returns the updated asset', async () => {
    const result = await reactivateAsset(7)

    expect(requests).toEqual(['POST reactivate 7'])
    expect(result.status).toBe('Available')
  })

  it('posts to the archive endpoint and returns the archived asset', async () => {
    const result = await archiveAsset(7)

    expect(requests).toEqual(['POST archive 7'])
    expect(result.is_deleted).toBe(true)
    expect(result.status).toBe('Retired')
  })

  it('posts to the restore endpoint and preserves the operational status', async () => {
    const result = await restoreAsset(7)

    expect(requests).toEqual(['POST restore 7'])
    expect(result.is_deleted).toBe(false)
    expect(result.status).toBe('Retired')
  })

  it('keeps the backend rule message when retirement is refused', async () => {
    await expect(retireAsset(8)).rejects.toMatchObject({
      status: 400,
      message: "This asset has an active loan and can't be retired.",
    })
  })
})
