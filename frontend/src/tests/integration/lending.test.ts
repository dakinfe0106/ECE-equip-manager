import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { csrfHandler, TEST_CSRF_TOKEN } from '../csrfHandler'
import { apiBaseUrl } from '../../api'
import { extendLoan, returnLoan } from '../../features/lending/api'
import type { LoanRecord } from '../../features/lending/types'

const loan: LoanRecord = {
  loan_id: 20,
  asset_id: 104,
  asset_identifier: 'ECE-104',
  equipment_name: 'Network Tester',
  borrower_id: 5,
  borrower_unb_id: 'UNB-005',
  borrower_name: 'Ada Lovelace',
  checkout_date: '2026-11-16',
  expected_return_date: '2030-01-01',
  actual_return_date: null,
  return_condition: null,
  status: 'on_loan',
}

const server = setupServer(csrfHandler)

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe('Lending write API with mocked HTTP', () => {
  it('extends a loan with the CSRF token issued by the API', async () => {
    let csrfHeader: string | null = null
    let requestBody: unknown
    server.use(http.patch(`${apiBaseUrl}/loans/20/`, async ({ request }) => {
      csrfHeader = request.headers.get('X-CSRFToken')
      requestBody = await request.json()
      return HttpResponse.json({ ...loan, expected_return_date: '2030-02-01' })
    }))

    const result = await extendLoan(20, { expected_return_date: '2030-02-01' })

    expect(csrfHeader).toBe(TEST_CSRF_TOKEN)
    expect(requestBody).toEqual({ expected_return_date: '2030-02-01' })
    expect(result.expected_return_date).toBe('2030-02-01')
  })

  it('returns a loan with the CSRF token issued by the API', async () => {
    let csrfHeader: string | null = null
    server.use(http.post(`${apiBaseUrl}/loans/20/return/`, ({ request }) => {
      csrfHeader = request.headers.get('X-CSRFToken')
      return HttpResponse.json({
        loan: { ...loan, status: 'returned', actual_return_date: '2026-11-20' },
        maintenance_required: false,
      })
    }))

    const result = await returnLoan(20, {
      actual_return_date: '2026-11-20',
      return_condition: 'Intact',
    })

    expect(csrfHeader).toBe(TEST_CSRF_TOKEN)
    expect(result.loan.status).toBe('returned')
  })

  it('does not send the write when the CSRF token cannot be fetched', async () => {
    let writeSent = false
    server.use(
      http.get(`${apiBaseUrl}/auth/csrf/`, () => new HttpResponse(null, { status: 503 })),
      http.patch(`${apiBaseUrl}/loans/20/`, () => {
        writeSent = true
        return HttpResponse.json(loan)
      }),
    )

    await expect(
      extendLoan(20, { expected_return_date: '2030-02-01' }),
    ).rejects.toMatchObject({ status: 503 })
    expect(writeSent).toBe(false)
  })
})
