// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it } from 'vitest'
import AppRoutes from '../AppRoutes'
import Sidebar from '../components/layout/Sidebar'
import type { CurrentUser } from '../features/auth/api'
import { technicianAuth, withAuth } from './authTestUtils'

afterEach(cleanup)

function authFor(role: CurrentUser['role']) {
  return { ...technicianAuth, user: { ...technicianAuth.user!, role } }
}

function pageHtml(path: string, role: CurrentUser['role'] = 'TECHNICIAN') {
  return renderToString(
    <MemoryRouter initialEntries={[path]}>{withAuth(<AppRoutes />, authFor(role))}</MemoryRouter>,
  )
}

describe('Sidebar navigation', () => {
  it.each([
    ['ADMINISTRATOR', []],
    ['TECHNICIAN', ['Dashboard', 'Assets', 'Lending', 'Borrowers', 'Maintenance', 'Analytics', 'Import & Export', 'Settings', 'Technician Accounts']],
    ['FACULTY', []],
  ] as const)('shows the documented navigation for %s', (role, labels) => {
    render(<MemoryRouter>{withAuth(<Sidebar />, authFor(role))}</MemoryRouter>)
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(within(nav).queryAllByRole('link').map((link) => link.getAttribute('aria-label'))).toEqual(labels)
    expect(screen.queryByRole('group', { name: 'Technician management' }) !== null).toBe(role === 'TECHNICIAN')
    expect(screen.getByRole('link', { name: 'ECE Equipment Manager home' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy()
  })

  it('highlights the current page and shows the first two letters of the name', () => {
    render(<MemoryRouter initialEntries={['/borrowers']}>{withAuth(<Sidebar />, {
      ...authFor('TECHNICIAN'), user: { ...technicianAuth.user!, role: 'TECHNICIAN', first_name: 'Tech', last_name: 'User' },
    })}</MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Borrowers' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Dashboard' }).getAttribute('aria-current')).toBeNull()
    expect(screen.getByText('TE')).toBeTruthy()
  })
})

describe('Demo page routes', () => {
  it('renders the Technician Accounts page instead of an in-progress placeholder', () => {
    const html = pageHtml('/users')
    const container = document.createElement('div')
    container.innerHTML = html
    expect(within(container).getByRole('heading', { name: 'Technician Accounts', level: 1 })).toBeTruthy()
    expect(within(container).getByRole('button', { name: /add technician/i })).toBeTruthy()
    expect(within(container).getByText('Loading technician accounts…')).toBeTruthy()
    expect(within(container).queryByText('This page is still in progress.')).toBeNull()
    expect(within(container).getByRole('banner', { name: 'Application header' })).toBeTruthy()
  })

  it('renders the maintenance page instead of the in-progress placeholder', () => {
    const html = pageHtml('/maintenance')
    const container = document.createElement('div')
    container.innerHTML = html

    expect(within(container).getByRole('heading', { name: 'Maintenance', level: 1 })).toBeTruthy()
    expect(within(container).getByText('Search Asset ID')).toBeTruthy()
    expect(within(container).queryByText('This page is still in progress.')).toBeNull()
  })

  it('renders the Import & Export page for Technicians', () => {
    const role = 'TECHNICIAN'
    const html = pageHtml('/import-export', role)
    const container = document.createElement('div')
    container.innerHTML = html

    expect(within(container).getByRole('heading', { name: 'Import & Export', level: 1 })).toBeTruthy()
    expect(within(container).getByRole('button', { name: 'Import Records' })).toBeTruthy()
    expect(within(container).getByRole('button', { name: 'Export Records' })).toBeTruthy()
    expect(within(container).queryByText('This page is still in progress.')).toBeNull()
  })

  it.each(['/loans', '/maintenance', '/import-export', '/users'])('denies Faculty direct access to %s', (path) => {
    const html = pageHtml(path, 'FACULTY')
    expect(html).toContain('Access denied')
    expect(html).not.toContain('This page is still in progress.')
  })

  it.each(['ADMINISTRATOR', 'FACULTY'] as const)(
    'denies %s direct access to all EMS routes',
    (role) => {
      for (const path of ['/', '/assets', '/borrowers', '/loans', '/maintenance', '/analytics', '/import-export', '/settings', '/users']) {
        expect(pageHtml(path, role)).toContain('Access denied')
      }
    },
  )

  it('renders the API-backed Borrowers page for Technicians', () => {
    const html = pageHtml('/borrowers', 'TECHNICIAN')
    expect(html).toContain('>Borrowers</h1>')
    expect(html).toContain('Loading borrower records')
    expect(html).toContain('href="/borrowers"')
    expect(html).not.toContain('This page is still in progress.')
  })

  it('allows Technicians to access technician account management', () => {
    expect(pageHtml('/users', 'TECHNICIAN')).toContain('Technician Accounts')
    expect(pageHtml('/users', 'TECHNICIAN')).not.toContain('Access denied')
  })

  it('denies Administrators direct access to technician account management', () => {
    expect(pageHtml('/users', 'ADMINISTRATOR')).toContain('Access denied')
  })

  it('denies Faculty access to the Analytics page', () => {
    const html = pageHtml('/analytics', 'FACULTY')
    expect(html).toContain('Access denied')
    expect(html).not.toContain('This page is still in progress.')
  })

  it.each(['/categories', '/equipment-types'])('retires the frontend route %s', (path) => {
    expect(pageHtml(path)).toContain('Page not found')
  })

  it('requires login before showing placeholder pages', async () => {
    render(<MemoryRouter initialEntries={['/users']}>{withAuth(<AppRoutes />, {
      ...technicianAuth, user: null,
    })}</MemoryRouter>)
    expect(await screen.findByRole('heading', { name: 'Sign in to your workspace' })).toBeTruthy()
    expect(screen.queryByText('This page is still in progress.')).toBeNull()
    expect(screen.queryByRole('complementary')).toBeNull()
  })
})
