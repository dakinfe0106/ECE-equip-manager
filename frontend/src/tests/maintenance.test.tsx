// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { apiBaseUrl } from '../api'
import { hasPermission } from '../features/auth/api'
import AppRoutes from '../AppRoutes'
import MaintenanceHistory from '../features/maintenance/components/MaintenanceHistory'
import MaintenanceRecordDialog from '../features/maintenance/components/MaintenanceRecordDialog'
import MaintenancePage from '../pages/MaintenancePage'
import { technicianAuth, withAuth } from './authTestUtils'

const maintenanceRecord = {
  maintenance_id: 17,
  asset: {
    asset_id: 31,
    asset_identifier: 'MAINT-031',
    name: 'Digital multimeter',
    status: 'Under_Maintenance',
    equipment_type: 'Multimeter',
  },
  technician: {
    id: 8,
    username: 'tech',
    first_name: 'Taylor',
    last_name: 'Tech',
  },
  maintenance_type: 'Repair',
  priority: 'High',
  start_date: '2025-01-10',
  end_date: null,
  status: 'In Progress',
}

const server = setupServer(
  http.get(`${apiBaseUrl}/maintenance-records/`, () =>
    HttpResponse.json({
      count: 1,
      next: null,
      previous: null,
      results: [maintenanceRecord],
    }),
  ),
  http.get(`${apiBaseUrl}/maintenance-records/technicians/`, () =>
    HttpResponse.json([maintenanceRecord.technician]),
  ),
)

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' })
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open')
  }
})

afterEach(() => {
  cleanup()
  server.resetHandlers()
})

afterAll(() => server.close())

function renderMaintenancePage(
  initialEntries: ComponentProps<typeof MemoryRouter>['initialEntries'] = [
    '/maintenance',
  ],
) {
  render(
    <MemoryRouter initialEntries={initialEntries}>
      {withAuth(<MaintenancePage />)}
    </MemoryRouter>,
  )
}

describe('Maintenance permissions', () => {
  it('allows technicians and administrators but not faculty', () => {
    const technician = technicianAuth.user
    const administrator = { ...technician!, role: 'ADMINISTRATOR' as const }
    const faculty = { ...technician!, role: 'FACULTY' as const }

    expect(hasPermission(technician, 'maintenance.view_maintenancerecord')).toBe(true)
    expect(hasPermission(administrator, 'maintenance.add_maintenancerecord')).toBe(false)
    expect(hasPermission(faculty, 'maintenance.view_maintenancerecord')).toBe(false)
  })
})

describe('Maintenance page', () => {
  it('uses the exact asset filter and opens maintenance with the selected asset', async () => {
    let requestedAssetId = ''
    server.use(http.get(`${apiBaseUrl}/maintenance-records/`, ({ request }) => {
      requestedAssetId = new URL(request.url).searchParams.get('asset_id') ?? ''
      return HttpResponse.json({
        count: 1,
        next: null,
        previous: null,
        results: [maintenanceRecord],
      })
    }))

    renderMaintenancePage([{
      pathname: '/maintenance',
      search: '?asset_id=31&create=1',
      state: {
        preselectedAsset: {
          asset_id: 31,
          asset_identifier: 'MAINT-031',
          name: 'Digital multimeter',
        },
      },
    }])

    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(screen.getByText('MAINT-031 · Digital multimeter')).toBeTruthy()
    expect(screen.getByText(/current status and maintenance restrictions/)).toBeTruthy()
    expect(screen.getByText(/Showing maintenance history for asset ID/).textContent)
      .toContain('31')
    await waitFor(() => {
      expect(requestedAssetId).toBe('31')
    })
  })

  it('renders the maintenance list controls and loading state', () => {
    const html = renderToString(
      <MemoryRouter>
        {withAuth(<MaintenancePage />)}
      </MemoryRouter>,
    )

    expect(html).toContain('Maintenance')
    expect(html).toContain('New Maintenance')
    expect(html).toContain('Search Asset ID')
    expect(html).toContain('All statuses')
    expect(html).toContain('Maintenance Type')
    expect(html).toContain('All priorities')
    expect(html).toContain('Loading maintenance records')
  })

  it('opens maintenance details when any part of a row is clicked', async () => {
    const user = userEvent.setup()
    renderMaintenancePage()

    await user.click(await screen.findByText('Digital multimeter'))

    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(screen.getByText('Maintenance record · 17')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'View' })).toBeNull()
  })

  it.each(['Enter', 'Space'])('opens maintenance details with the %s key', async (key) => {
    const user = userEvent.setup()
    renderMaintenancePage()
    const row = await screen.findByRole('row', {
      name: 'Open maintenance details for MAINT-031',
    })

    row.focus()
    if (key === 'Enter') {
      await user.keyboard('{Enter}')
    } else {
      await user.keyboard(' ')
    }

    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(screen.getByText('Maintenance record · 17')).toBeTruthy()
  })

  it('renders the create form with maintenance fields', () => {
    const html = renderToString(
      <MaintenanceRecordDialog
        mode="create"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    )

    expect(html).toContain('Search available equipment by Asset ID')
    expect(html).toContain('Maintenance Type')
    expect(html).toContain('Preventative Care')
    expect(html).toContain('Responsible Technician')
    expect(html).toContain('Start Date')
    expect(html).toContain('Save Maintenance')
  })

  it('limits the start date to today', () => {
    render(
      <MaintenanceRecordDialog
        mode="create"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    )

    const today = new Date().toLocaleDateString('en-CA')
    const startDate = screen.getByLabelText(/Start Date/) as HTMLInputElement
    expect(startDate.max).toBe(today)
    expect(startDate.value).toBe(today)
  })

  it('shows loading history for an asset', () => {
    const html = renderToString(<MaintenanceHistory assetId={12} />)

    expect(html).toContain('Maintenance History')
    expect(html).toContain('Loading maintenance history')
  })

  it('allows technicians to open the route and denies faculty', () => {
    const technicianHtml = renderToString(
      <MemoryRouter initialEntries={['/maintenance']}>
        {withAuth(<AppRoutes />)}
      </MemoryRouter>,
    )
    const faculty = {
      ...technicianAuth,
      user: {
        ...technicianAuth.user!,
        role: 'FACULTY' as const,
        role_label: 'Faculty',
      },
    }
    const facultyHtml = renderToString(
      <MemoryRouter initialEntries={['/maintenance']}>
        {withAuth(<AppRoutes />, faculty)}
      </MemoryRouter>,
    )

    expect(technicianHtml).toContain('Search Asset ID')
    expect(facultyHtml).toContain('Access denied')
    expect(facultyHtml).not.toContain('Search Asset ID')
  })
})
