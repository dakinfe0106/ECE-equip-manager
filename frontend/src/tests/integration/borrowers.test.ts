import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { csrfHandler, TEST_CSRF_TOKEN } from '../csrfHandler'
import { apiBaseUrl } from '../../api'
import {
  BorrowerRequestError,
  AnnualBorrowerImportRequestError,
  createBorrower,
  fetchBorrowerDetails,
  fetchBorrowers,
  getBorrowerDisplayName,
  importAnnualBorrowerRoster,
  updateBorrower,
  type BorrowerCreateInput,
  type BorrowerDetailsRecord,
  type PaginatedBorrowers,
} from '../../features/borrowers/api'

const response: PaginatedBorrowers = {
  count: 1,
  next: null,
  previous: null,
  results: [
    {
      borrower_id: 1,
      unb_id: '0000101',
      display_name: 'Ada Lovelace',
      first_name: 'Ada',
      last_name: 'Lovelace',
      username: '',
      active_loans_count: 1,
      eligibility_status: 'unavailable',
      standing: 'good_standing',
    },
  ],
}

const borrowerDetails: BorrowerDetailsRecord = {
  borrower_id: 1,
  unb_id: '0000101',
  display_name: 'Ada Lovelace',
  first_name: 'Ada',
  last_name: 'Lovelace',
  username: '',
  active_loans_count: 1,
  eligibility_status: 'unavailable',
  standing: 'good_standing',
  negligent_damage_flag: false,
  unresolved_damage_flag_count: 0,
  damage_warning_level: 'no_warning',
  damage_eligible: true,
  is_manual_enrollment: false,
  certifications: [],
}

const updatedBorrowerDetails: BorrowerDetailsRecord = {
  ...borrowerDetails,
  display_name: 'Adeline Lovelace',
}

const server = setupServer(
  csrfHandler,
  http.get(`${apiBaseUrl}/borrowers/`, () => HttpResponse.json(response)),
  http.post(`${apiBaseUrl}/borrowers/`, async ({ request }) => {
    const body = (await request.json()) as BorrowerCreateInput
    return HttpResponse.json(
      {
        borrower_id: 2,
        unb_id: body.unb_id,
        display_name: body.display_name,
        first_name: body.display_name,
        last_name: '',
        username: '',
        active_loans_count: 0,
        eligibility_status: 'unavailable',
        standing: 'good_standing',
      },
      { status: 201 },
    )
  }),
  http.get(`${apiBaseUrl}/borrowers/:borrowerId/`, ({ params }) => (
    Number(params.borrowerId) === borrowerDetails.borrower_id
      ? HttpResponse.json(borrowerDetails)
      : new HttpResponse(null, { status: 404 })
  )),
  http.patch(`${apiBaseUrl}/borrowers/:borrowerId/`, async ({ params, request }) => {
    if (Number(params.borrowerId) === borrowerDetails.borrower_id) {
      const body = (await request.json()) as { display_name: string }
      return HttpResponse.json({ ...borrowerDetails, display_name: body.display_name })
    }
    return new HttpResponse(null, { status: 404 })
  }),
  http.post(`${apiBaseUrl}/borrowers/annual-import/`, async ({ request }) => {
    const body = await request.formData()
    const file = body.get('file')
    if (!(file instanceof File)) return HttpResponse.json({ file: ['Select a file.'] }, { status: 400 })
    return HttpResponse.json({
      year: 2026,
      created_count: 2,
      existing_count: 1,
      authorized_count: 3,
      deauthorized_count: 4,
      newly_enrolled_borrowers: [
        { unb_id: '101', display_name: 'Ada Lovelace', record_created: true },
      ],
      deauthorized_borrowers: [
        { unb_id: '104', display_name: 'Grace Hopper' },
      ],
      borrowers_with_outstanding_loans: [
        { unb_id: '104', display_name: 'Grace Hopper', active_loans_count: 1 },
      ],
    })
  }),
)

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe('Borrowers API client', () => {
  it('resolves effective names in display, legacy-name, then username order', () => {
    expect(getBorrowerDisplayName({
      display_name: 'Ana María van der Meer',
      first_name: 'Legacy',
      last_name: 'Name',
      username: 'login',
    })).toBe('Ana María van der Meer')
    expect(getBorrowerDisplayName({
      first_name: 'Grace',
      last_name: 'Hopper',
      username: 'login',
    })).toBe('Grace Hopper')
    expect(getBorrowerDisplayName({
      first_name: '',
      last_name: '',
      username: 'imported-login',
    })).toBe('imported-login')
  })

  it('uploads the annual list as multipart form data', async () => {
    let uploadedFileName = ''
    server.use(http.post(`${apiBaseUrl}/borrowers/annual-import/`, async ({ request }) => {
      const body = await request.formData()
      const file = body.get('file')
      if (file instanceof File) uploadedFileName = file.name
      return HttpResponse.json({
        year: 2026,
        created_count: 2,
        existing_count: 1,
        authorized_count: 3,
        deauthorized_count: 4,
        newly_enrolled_borrowers: [
          { unb_id: '101', display_name: 'Ada Lovelace', record_created: true },
        ],
        deauthorized_borrowers: [
          { unb_id: '104', display_name: 'Grace Hopper' },
        ],
        borrowers_with_outstanding_loans: [
          { unb_id: '104', display_name: 'Grace Hopper', active_loans_count: 1 },
        ],
      })
    }))

    await expect(importAnnualBorrowerRoster(new File(
      ['ID,Username,Year\n101,ada,2026\n'],
      'borrowers.txt',
      { type: 'text/plain' },
    ))).resolves.toEqual({
      year: 2026,
      created_count: 2,
      existing_count: 1,
      authorized_count: 3,
      deauthorized_count: 4,
      newly_enrolled_borrowers: [
        { unb_id: '101', display_name: 'Ada Lovelace', record_created: true },
      ],
      deauthorized_borrowers: [
        { unb_id: '104', display_name: 'Grace Hopper' },
      ],
      borrowers_with_outstanding_loans: [
        { unb_id: '104', display_name: 'Grace Hopper', active_loans_count: 1 },
      ],
    })
    expect(uploadedFileName).toBe('borrowers.txt')
  })

  it('preserves row validation details from a rejected annual import', async () => {
    server.use(http.post(`${apiBaseUrl}/borrowers/annual-import/`, () =>
      HttpResponse.json({
        rows: [{ line: 2, errors: ['ID is required.'] }],
      }, { status: 400 }),
    ))

    await expect(importAnnualBorrowerRoster(new File(
      ['ID,Username,Year\n'],
      'borrowers.csv',
      { type: 'text/csv' },
    ))).rejects.toEqual(expect.objectContaining({
      name: AnnualBorrowerImportRequestError.name,
      status: 400,
      errors: { rows: [{ line: 2, errors: ['ID is required.'] }] },
    }))
  })

  it('loads the paginated borrower response', async () => {
    await expect(fetchBorrowers()).resolves.toEqual(response)
  })

  it('sends the requested page and trimmed search value', async () => {
    let requestedUrl = ''
    server.use(http.get(`${apiBaseUrl}/borrowers/`, ({ request }) => {
      requestedUrl = request.url
      return HttpResponse.json(response)
    }))

    await fetchBorrowers(2, '  ada lovelace  ')

    const params = new URL(requestedUrl).searchParams
    expect(params.get('page')).toBe('2')
    expect(params.get('search')).toBe('ada lovelace')
  })

  it('sends eligibility, standing, and active-loan filters with search', async () => {
    let requestedUrl = ''
    server.use(http.get(`${apiBaseUrl}/borrowers/`, ({ request }) => {
      requestedUrl = request.url
      return HttpResponse.json(response)
    }))

    await fetchBorrowers(2, '  ada  ', undefined, {
      eligibility_status: 'ineligible',
      standing: 'first_warning',
      active_loans: 'no_loans',
    })

    const params = new URL(requestedUrl).searchParams
    expect(params.get('page')).toBe('2')
    expect(params.get('search')).toBe('ada')
    expect(params.get('eligibility_status')).toBe('ineligible')
    expect(params.get('standing')).toBe('first_warning')
    expect(params.get('active_loans')).toBe('no_loans')
  })

  it('omits empty search and reports authorization errors', async () => {
    let requestedUrl = ''
    server.use(http.get(`${apiBaseUrl}/borrowers/`, ({ request }) => {
      requestedUrl = request.url
      return new HttpResponse(null, { status: 403 })
    }))

    await expect(fetchBorrowers(1, '   ')).rejects.toBeInstanceOf(BorrowerRequestError)
    await expect(fetchBorrowers()).rejects.toMatchObject({ status: 403 })
    expect(new URL(requestedUrl).searchParams.has('search')).toBe(false)
  })

  it('loads details using the selected numeric borrower ID', async () => {
    let requestedUrl = ''
    server.use(http.get(`${apiBaseUrl}/borrowers/:borrowerId/`, ({ request }) => {
      requestedUrl = request.url
      return HttpResponse.json(borrowerDetails)
    }))

    await expect(fetchBorrowerDetails(1)).resolves.toEqual(borrowerDetails)
    expect(requestedUrl).toBe(`${apiBaseUrl}/borrowers/1/`)
  })

  it('reports details authorization and not-found failures', async () => {
    server.use(http.get(`${apiBaseUrl}/borrowers/:borrowerId/`, ({ params }) => (
      Number(params.borrowerId) === 1
        ? new HttpResponse(null, { status: 403 })
        : new HttpResponse(null, { status: 404 })
    )))

    await expect(fetchBorrowerDetails(1)).rejects.toMatchObject({ status: 403 })
    await expect(fetchBorrowerDetails(2)).rejects.toBeInstanceOf(BorrowerRequestError)
  })

  it('updates the borrower first name successfully via PATCH', async () => {
    let capturedBody: unknown = null
    let requestedUrl = ''

    server.use(
      http.patch(`${apiBaseUrl}/borrowers/:borrowerId/`, async ({ request }) => {
        requestedUrl = request.url
        capturedBody = await request.json()
        return HttpResponse.json(updatedBorrowerDetails)
      }),
    )

    const result = await updateBorrower(1, { display_name: 'Adeline Lovelace' })
    expect(requestedUrl).toBe(`${apiBaseUrl}/borrowers/1/`)
    expect(capturedBody).toEqual({ display_name: 'Adeline Lovelace' })
    expect(result.display_name).toBe('Adeline Lovelace')
  })

  it('sends certification_ids when updating a borrower', async () => {
    let capturedBody: unknown = null

    server.use(
      http.patch(`${apiBaseUrl}/borrowers/:borrowerId/`, async ({ request }) => {
        capturedBody = await request.json()
        return HttpResponse.json({
          ...borrowerDetails,
          certifications: [{ certification_id: 3, name: 'WHMIS' }],
        })
      }),
    )

    const result = await updateBorrower(1, { display_name: 'Ada Lovelace', certification_ids: [3] })
    expect(capturedBody).toEqual({ display_name: 'Ada Lovelace', certification_ids: [3] })
    expect(result.certifications).toEqual([{ certification_id: 3, name: 'WHMIS' }])
  })

  it('reports a rejected certification assignment', async () => {
    server.use(
      http.patch(`${apiBaseUrl}/borrowers/:borrowerId/`, () => HttpResponse.json(
        { certification_ids: ['Do not include the same certification more than once.'] },
        { status: 400 },
      )),
    )

    await expect(
      updateBorrower(1, { display_name: 'Ada Lovelace', certification_ids: [3, 3] }),
    ).rejects.toMatchObject({
      status: 400,
      fieldErrors: {
        certification_ids: ['Do not include the same certification more than once.'],
      },
    })
  })

  it('creates a new borrower successfully via POST', async () => {
    let capturedBody: unknown = null
    let requestedUrl = ''
    let csrfHeader: string | null = null

    server.use(
      http.post(`${apiBaseUrl}/borrowers/`, async ({ request }) => {
        requestedUrl = request.url
        csrfHeader = request.headers.get('X-CSRFToken')
        capturedBody = await request.json()
        return HttpResponse.json(
          {
            borrower_id: 2,
            unb_id: '3519271',
            display_name: 'Kobi van der Mensah',
            first_name: 'Kobi',
            last_name: 'Mensah',
            active_loans_count: 0,
            eligibility_status: 'unavailable',
            standing: 'good_standing',
          },
          { status: 201 },
        )
      }),
    )

    const result = await createBorrower({
      unb_id: '3519271',
      display_name: 'Kobi van der Mensah',
    })

    expect(requestedUrl).toBe(`${apiBaseUrl}/borrowers/`)
    expect(csrfHeader).toBe(TEST_CSRF_TOKEN)
    expect(capturedBody).toEqual({
      unb_id: '3519271',
      display_name: 'Kobi van der Mensah',
    })
    expect(result).toEqual({
      borrower_id: 2,
      unb_id: '3519271',
      display_name: 'Kobi van der Mensah',
      first_name: 'Kobi',
      last_name: 'Mensah',
      active_loans_count: 0,
      eligibility_status: 'unavailable',
      standing: 'good_standing',
    })
  })

  it('throws BorrowerRequestError with fieldErrors when POST fails with 400', async () => {
    server.use(
      http.post(`${apiBaseUrl}/borrowers/`, () =>
        HttpResponse.json(
          { unb_id: ['A borrower with this UNB ID already exists.'] },
          { status: 400 },
        ),
      ),
    )

    await expect(
      createBorrower({ unb_id: '0000101', display_name: 'Duplicate' }),
    ).rejects.toMatchObject({
      status: 400,
      fieldErrors: {
        unb_id: ['A borrower with this UNB ID already exists.'],
      },
    })
  })
})