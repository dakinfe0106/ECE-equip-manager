import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { apiBaseUrl } from '../../api'
import { reactivateAsset, retireAsset } from '../../features/assets/api'

const asset = {
  asset_id: 7,
  asset_identifier: 'SHOP-007',
  name: 'Oscilloscope',
  serial_number: '',
  acquisition_date: null,
  status: 'Retired' as const,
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

  it('keeps the backend rule message when retirement is refused', async () => {
    await expect(retireAsset(8)).rejects.toMatchObject({
      status: 400,
      message: "This asset has an active loan and can't be retired.",
    })
  })
})
