// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import AppRoutes from '../AppRoutes'
import { withAuth } from './authTestUtils'

const dashboard = { total_assets: 4, available_assets: 2, on_loan_assets: 1, under_maintenance_assets: 1 }

function mockApi() {
  const requests: URL[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(input instanceof Request ? input.url : input)
    requests.push(url)
    const status = url.searchParams.get('status')
    const page = (results: unknown[], count = results.length) => Response.json({
      count, results, next: null, previous: null,
    })
    if (url.pathname.endsWith('/dashboard/')) return Response.json(dashboard)
    if (url.pathname.endsWith('/assets/')) {
      return page([{
        asset_id: 1, asset_identifier: 'EMS-000001', name: status ? 'Available meter' : 'All inventory meter',
        serial_number: '', acquisition_date: null, status: 'Available',
        equipment_type: { type_id: 1, name: 'Meter', category: { category_id: 1, name: 'Tools' } },
      }], 40)
    }
    if (url.pathname.endsWith('/maintenance-records/')) {
      return page([{
        maintenance_id: 1,
        asset: { asset_id: 2, asset_identifier: 'EMS-000002', name: status ? 'Open repair meter' : 'All repair meter' },
        technician: { first_name: 'Taylor', last_name: 'Tech', username: 'tech' },
        maintenance_type: 'Repair', priority: 'High', start_date: '2025-01-10',
        end_date: null, status: 'In Progress',
      }], 40)
    }
    if (url.pathname.endsWith('/loans/')) {
      const first = status === 'overdue' ? 'Overdue meter' : status === 'on_loan' ? 'Open meter' : 'All loans meter'
      return Response.json(Array.from({ length: 12 }, (_, index) => ({
        loan_id: index + 1, asset_id: index + 1, asset_identifier: 'LOAN-' + index,
        equipment_name: index === 0 ? first : 'Loan meter ' + index,
        borrower_id: 1, borrower_unb_id: 'UNB-005', borrower_name: 'Sample borrower',
        checkout_date: '2025-01-01', expected_return_date: '2025-02-01', actual_return_date: null,
        return_condition: null, status: status === 'overdue' ? 'overdue' : 'on_loan',
      })))
    }
    if (url.pathname.endsWith('/categories/') || url.pathname.endsWith('/equipment-types/')) {
      return Response.json([])
    }
    return new Response(null, { status: 404 })
  })
  return (resource: string) => requests.filter((url) => url.pathname.endsWith('/' + resource + '/'))
}

function HistoryControls() {
  const navigate = useNavigate()
  const { search } = useLocation()
  return <>
    <output aria-label="Current query">{search}</output>
    <button onClick={() => void navigate(-1)}>Browser Back</button>
    <button onClick={() => void navigate(1)}>Browser Forward</button>
  </>
}

function renderApp(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      {withAuth(<><HistoryControls /><AppRoutes /></>)}
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it.each([
  ['Total Assets', 'title', 'assets', null, 'All inventory meter', 'Exclude retired assets', '', true],
  ['Available Assets', 'count', 'assets', 'Available', 'Available meter', 'Status', 'Available', false],
  ['Assets On Loan', 'icon', 'loans', 'on_loan', 'Open meter', 'Loan state', 'on_loan', false],
  ['Overdue Loans', 'surface', 'loans', 'overdue', 'Overdue meter', 'Loan state', 'overdue', false],
  ['Under Maintenance', 'details text', 'maintenance-records', 'in_progress', 'Open repair meter', 'Status', 'in_progress', false],
] as const)('opens %s from its %s with the expected filters in its first list request and controls', async (card, target, resource, status, row, control, value, excludeRetired) => {
  const requests = mockApi()
  const user = userEvent.setup()
  renderApp()
  const summary = await screen.findByRole('article', { name: card })
  const content = within(summary)
  const link = content.getByRole('link', { name: new RegExp(card, 'i') })
  const clickTarget = {
    title: () => content.getByText(card),
    count: () => content.findByText(String(dashboard.available_assets)),
    icon: () => summary.querySelector('svg')!,
    surface: () => link,
    'details text': () => content.getByText(/view detailed records/i),
  }[target]
  const element = await clickTarget()
  const before = requests(resource).length
  await user.click(element)
  await within(await screen.findByRole('table')).findByText(row, { exact: false })
  const request = requests(resource)[before]
  expect(request?.searchParams.get('status')).toBe(status)
  expect(request?.searchParams.get('exclude_retired')).toBe(excludeRetired ? 'true' : null)
  if (resource !== 'maintenance-records') await user.click(await screen.findByRole('button', { name: /filters/i }))
  if (control === 'Exclude retired assets') {
    expect((screen.getByRole('checkbox', { name: control }) as HTMLInputElement).checked).toBe(true)
  } else {
    expect((screen.getByRole('combobox', { name: control }) as HTMLSelectElement).value).toBe(value)
  }
})

it('restores Lending status from history and on reload while preserving borrower and search', async () => {
  const requests = mockApi()
  const user = userEvent.setup()
  const path = '/loans?borrower_unb_id=UNB-005&search=meter&status=overdue'
  const app = renderApp(path)
  await screen.findByText('Overdue meter', { exact: false })
  expect(requests('loans')[0]?.searchParams.get('status')).toBe('overdue')
  await user.click(screen.getByRole('button', { name: 'Next' }))
  expect(screen.getByText('Page 2 of 2')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: /filters/i }))
  await user.selectOptions(screen.getByRole('combobox', { name: /loan state/i }), 'all')
  await user.click(screen.getByRole('button', { name: /apply filters/i }))
  await screen.findByText('All loans meter', { exact: false })
  expect(screen.getByText('Page 1 of 2')).toBeTruthy()
  const cleared = requests('loans').at(-1)?.searchParams
  expect(cleared?.get('status')).toBeNull()
  expect(cleared?.get('borrower_unb_id')).toBe('UNB-005')
  expect(cleared?.get('search')).toBe('meter')

  await user.click(screen.getByRole('button', { name: 'Browser Back' }))
  await screen.findByText('Overdue meter', { exact: false })
  await user.click(screen.getByRole('button', { name: 'Browser Forward' }))
  await screen.findByText('All loans meter', { exact: false })
  app.unmount()
  renderApp(path)
  await screen.findByText('Overdue meter', { exact: false })
  expect(requests('loans').at(-1)?.searchParams.get('status')).toBe('overdue')
})

it.each([
  ['assets', 'assets', 'Available', 'All inventory meter'],
  ['maintenance', 'maintenance-records', 'in_progress', 'All repair meter'],
])('ignores an invalid %s status and clears a valid one at page 1', async (route, resource, status, unfilteredRow) => {
  const requests = mockApi()
  const user = userEvent.setup()
  const invalid = renderApp('/' + route + '?status=invalid')
  await screen.findByText(unfilteredRow)
  expect(requests(resource)[0]?.searchParams.get('status')).toBeNull()
  invalid.unmount()

  renderApp('/' + route + '?status=' + status)
  await screen.findByText(route === 'assets' ? 'Available meter' : 'Open repair meter')
  await user.click(screen.getByRole('button', { name: /next/i }))
  if (route === 'assets') await user.click(screen.getByRole('button', { name: /filters/i }))
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  await screen.findByText(unfilteredRow)
  expect(requests(resource).at(-1)?.searchParams.get('status')).toBeNull()
  expect(requests(resource).at(-1)?.searchParams.get('page')).toBe('1')
  expect(screen.getByLabelText('Current query').textContent).toBe('')

  await user.click(screen.getByRole('button', { name: 'Browser Back' }))
  await screen.findByText(route === 'assets' ? 'Available meter' : 'Open repair meter')
  expect(requests(resource).at(-1)?.searchParams.get('status')).toBe(status)
  expect(requests(resource).at(-1)?.searchParams.get('page')).toBe('1')
  await user.click(screen.getByRole('button', { name: 'Browser Forward' }))
  await screen.findByText(unfilteredRow)
  expect(requests(resource).at(-1)?.searchParams.get('status')).toBeNull()
})

it('ignores an invalid Lending status while applying the borrower filter on the first request', async () => {
  const requests = mockApi()
  renderApp('/loans?status=invalid&borrower_unb_id=UNB-005')
  await screen.findByText('All loans meter')
  expect(requests('loans')[0]?.searchParams.get('status')).toBeNull()
  expect(requests('loans')[0]?.searchParams.get('borrower_unb_id')).toBe('UNB-005')
})
