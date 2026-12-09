import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { apiBaseUrl } from '../../api'
import {
  confirmImport, ExportRequestError, fetchRecordsExport, ImportRequestError, validateImport,
  type ImportSummary,
} from '../../features/importExport/api'

const server = setupServer()
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe('Import & Export API', () => {
  it.each([
    ['inventory', '/assets/export/'],
    ['lending', '/loans/export/'],
  ] as const)('downloads the %s workbook with session credentials', async (record, path) => {
    server.use(http.get(`${apiBaseUrl}${path}`, ({ request }) => {
      expect(request.credentials).toBe('include')
      return new HttpResponse('workbook bytes', { headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      } })
    }))

    expect(await (await fetchRecordsExport(record)).text()).toBe('workbook bytes')
  })

  it('reports a permission error for 403', async () => {
    server.use(http.get(`${apiBaseUrl}/loans/export/`, () => new HttpResponse(null, { status: 403 })))

    await expect(fetchRecordsExport('lending')).rejects.toEqual(new ExportRequestError(403))
    await expect(fetchRecordsExport('lending')).rejects.toMatchObject({
      status: 403, message: 'Sign in or ask for access to export records.',
    })
  })

  it('reports a retryable error for server failures', async () => {
    server.use(http.get(`${apiBaseUrl}/assets/export/`, () => new HttpResponse(null, { status: 500 })))

    await expect(fetchRecordsExport('inventory')).rejects.toMatchObject({
      status: 500, message: 'Could not export records. Please try again.',
    })
  })
})

describe('Import records API', () => {
  const summary: ImportSummary = {
    totals: { rows: 1, added: 1, skipped: 0, rejected: 0, repairs: 0 },
    categories_created: ['Lab Kits'],
    types_created: [{ category: 'Lab Kits', name: 'Digital' }],
    sheets: [{ name: 'Lab Kits', added: 1, skipped: 0, rejected: 0 }],
    groups: [{ category: 'Lab Kits', type: 'Digital', added: 1, skipped: 0 }],
    flagged: [],
    rejected: [],
  }
  const workbook = () => new File(['workbook bytes'], 'equipment.xlsx')

  beforeEach(() => {
    server.use(http.get(`${apiBaseUrl}/auth/csrf/`, () => HttpResponse.json({ csrfToken: 'csrf-1' })))
  })

  it('validates a workbook with the file, CSRF token and session credentials', async () => {
    server.use(http.post(`${apiBaseUrl}/assets/import/validate/`, async ({ request }) => {
      expect(request.credentials).toBe('include')
      expect(request.headers.get('X-CSRFToken')).toBe('csrf-1')
      const form = await request.formData()
      expect((form.get('file') as File).name).toBe('equipment.xlsx')
      expect(form.has('repair_technician_id')).toBe(false)
      return HttpResponse.json(summary)
    }))

    expect(await validateImport(workbook())).toEqual(summary)
  })

  it('confirms an import with the repair technician', async () => {
    server.use(http.post(`${apiBaseUrl}/assets/import/`, async ({ request }) => {
      const form = await request.formData()
      expect(form.get('repair_technician_id')).toBe('7')
      return HttpResponse.json(summary, { status: 201 })
    }))

    expect(await confirmImport(workbook(), 7)).toEqual(summary)
  })

  it('reports a permission error for 403', async () => {
    server.use(http.post(`${apiBaseUrl}/assets/import/`, () => new HttpResponse(null, { status: 403 })))

    await expect(confirmImport(workbook())).rejects.toMatchObject({
      status: 403, message: 'Sign in or ask for access to import records.',
    })
  })

  it.each([
    [{ file: ['The file is not a readable .xlsx workbook.'] }, 'The file is not a readable .xlsx workbook.'],
    [{ repair_technician_id: ['Choose an active technician.'] }, 'Choose an active technician.'],
  ])('shows the backend message for 400 %j', async (body, message) => {
    server.use(http.post(`${apiBaseUrl}/assets/import/validate/`, () => HttpResponse.json(body, { status: 400 })))

    const error = await validateImport(workbook()).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ImportRequestError)
    expect(error).toMatchObject({ status: 400, message })
  })

  it.each([
    ['server failure', () => new HttpResponse(null, { status: 500 })],
    ['network failure', () => HttpResponse.error()],
  ])('reports a retryable error for a %s', async (_label, resolver) => {
    server.use(http.post(`${apiBaseUrl}/assets/import/`, resolver))

    await expect(confirmImport(workbook())).rejects.toMatchObject({
      message: 'Could not import records. Please try again.',
    })
  })
})
