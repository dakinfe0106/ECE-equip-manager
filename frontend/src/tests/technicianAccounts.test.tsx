// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import TechnicianAccountsPage from '../pages/TechnicianAccountsPage'
import { withAuth } from './authTestUtils'
import {
  createTechnicianAccount,
  deactivateTechnicianAccount,
  getTechnicianAccounts,
  restoreTechnicianAccount,
  updateTechnicianAccount,
  TechnicianAccountsError,
  type TechnicianAccount,
} from '../features/users/api'

vi.mock('../features/users/api', () => ({
  createTechnicianAccount: vi.fn(),
  deactivateTechnicianAccount: vi.fn(),
  getTechnicianAccounts: vi.fn(),
  restoreTechnicianAccount: vi.fn(),
  updateTechnicianAccount: vi.fn(),
  TechnicianAccountsError: class TechnicianAccountsError extends Error {
    status: number
    fields: Record<string, string[]> = {}

    constructor(status: number, message: string, fields: Record<string, string[]> = {}) {
      super(message)
      this.status = status
      this.fields = fields
    }
  },
}))

const technician: TechnicianAccount = {
  id: 1, username: 'shoptech', first_name: 'Shop', last_name: 'Technician',
  email: 'shoptech@example.test', role: 'TECHNICIAN', role_label: 'Technician', is_active: true,
}

const secondTechnician: TechnicianAccount = {
  ...technician, id: 2, username: 'secondtech', first_name: 'Second',
  email: 'second@example.test',
}

afterEach(cleanup)

const getAccountsMock = vi.mocked(getTechnicianAccounts)
const createAccountMock = vi.mocked(createTechnicianAccount)
const deactivateAccountMock = vi.mocked(deactivateTechnicianAccount)
const restoreAccountMock = vi.mocked(restoreTechnicianAccount)
const updateAccountMock = vi.mocked(updateTechnicianAccount)

beforeEach(() => {
  vi.clearAllMocks()
  getAccountsMock.mockResolvedValue([technician, secondTechnician])
})

describe('TechnicianAccountsPage', () => {
  it('loads technician accounts and filters by status and search', async () => {
    const user = userEvent.setup()
    render(withAuth(<TechnicianAccountsPage />))
    expect(await screen.findByText('shoptech')).toBeTruthy()
    expect(screen.getByText('secondtech')).toBeTruthy()
    expect(screen.getByText('Actions')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Edit secondtech' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Deactivate secondtech' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Edit shoptech' })).toBeNull()
    expect(screen.getByText('Edit your profile in Settings')).toBeTruthy()
    const search = screen.getByRole('searchbox', { name: 'Search technicians' })
    expect(search.getAttribute('placeholder')).toBe('Search name, username, or email…')
    await user.selectOptions(screen.getByLabelText('Status'), 'inactive')
    expect(screen.getByText('No technician accounts match your search.')).toBeTruthy()
    await user.selectOptions(screen.getByLabelText('Status'), 'all')
    await user.type(search, 'second')
    expect(screen.getByText('secondtech')).toBeTruthy()
    expect(screen.queryByText('shoptech')).toBeNull()
  })

  it('creates a Technician account and refreshes the visible list', async () => {
    const user = userEvent.setup()
    const created = { ...technician, id: 3, username: 'newtech', first_name: 'New' }
    createAccountMock.mockResolvedValue(created)
    render(withAuth(<TechnicianAccountsPage />))
    await user.click(await screen.findByRole('button', { name: /add technician/i }))
    await user.type(screen.getByLabelText(/first name/i), 'New')
    await user.type(screen.getByLabelText(/username/i), 'newtech')
    await user.type(screen.getByLabelText(/email address/i), 'new@example.test')
    await user.type(screen.getByLabelText(/^password \*/i), 'A-strong-test-password-726!')
    await user.type(screen.getByLabelText(/confirm password/i), 'A-strong-test-password-726!')
    await user.click(screen.getByRole('button', { name: 'Create Technician' }))
    await waitFor(() => expect(createAccountMock).toHaveBeenCalled())
    expect(await screen.findByText('newtech')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('newtech was created successfully.')
  })

  it('edits another technician while keeping self-profile changes in Settings', async () => {
    const user = userEvent.setup()
    const updated = {
      ...secondTechnician,
      first_name: 'Updated',
      last_name: 'Operator',
      email: 'updated@example.test',
    }
    updateAccountMock.mockResolvedValue(updated)
    render(withAuth(<TechnicianAccountsPage />))

    expect(await screen.findByText('shoptech')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Shop Technician' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Edit secondtech' }))
    const username = screen.getByLabelText(/username.*read only/i)
    const role = screen.getByLabelText(/role.*read only/i)
    expect(username).toHaveProperty('readOnly', true)
    expect(role).toHaveProperty('readOnly', true)
    const firstName = screen.getByLabelText('First name *')
    const lastName = screen.getByLabelText('Last name')
    const email = screen.getByLabelText(/email address/i)
    await user.clear(firstName)
    await user.type(firstName, 'Updated')
    await user.clear(lastName)
    await user.type(lastName, 'Operator')
    await user.clear(email)
    await user.type(email, 'updated@example.test')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(updateAccountMock).toHaveBeenCalledWith(2, {
      first_name: 'Updated',
      last_name: 'Operator',
      email: 'updated@example.test',
    }))
    expect((await screen.findByRole('status')).textContent).toContain('secondtech was updated successfully.')
    expect(screen.getByRole('button', { name: 'Updated Operator' })).toBeTruthy()
    expect(screen.getByText('updated@example.test')).toBeTruthy()
  })

  it('displays field errors when a technician edit is rejected', async () => {
    const user = userEvent.setup()
    updateAccountMock.mockRejectedValue(new TechnicianAccountsError(
      400,
      'Correct the highlighted field.',
      { email: ['This email address is invalid.'] },
    ))
    render(withAuth(<TechnicianAccountsPage />))

    await screen.findByText('shoptech')
    await user.click(screen.getByRole('button', { name: 'Edit secondtech' }))
    await user.clear(screen.getByLabelText('First name *'))
    await user.type(screen.getByLabelText('First name *'), 'Changed')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(await screen.findByText('This email address is invalid.')).toBeTruthy()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.queryByText('secondtech was updated successfully.')).toBeNull()
  })

  it('confirms and deactivates an account', async () => {
    const user = userEvent.setup()
    deactivateAccountMock.mockResolvedValue({ ...secondTechnician, is_active: false })
    render(withAuth(<TechnicianAccountsPage />))
    await user.click(await screen.findByRole('button', { name: 'Deactivate secondtech' }))
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Deactivate account' }))
    await waitFor(() => expect(deactivateAccountMock).toHaveBeenCalledWith(2))
    expect(await screen.findByText('Inactive', { selector: 'span' })).toBeTruthy()
  })

  it('keeps accounts with blank names manageable by username', async () => {
    const user = userEvent.setup()
    const namelessTechnician = {
      ...secondTechnician, username: 'nameless', first_name: '', last_name: '',
    }
    getAccountsMock.mockResolvedValue([technician, namelessTechnician])
    render(withAuth(<TechnicianAccountsPage />))

    expect(await screen.findByRole('button', { name: 'nameless' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Edit nameless' }))
    expect(screen.getByDisplayValue('nameless')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: 'Deactivate nameless' }))
    const confirmation = screen.getByRole('alertdialog').textContent
    expect(confirmation).toContain('nameless')
    expect(confirmation).toContain('will no longer be able to sign in')
  })

  it('cancels a restoration without calling the API', async () => {
    const user = userEvent.setup()
    const inactiveTechnician = { ...secondTechnician, is_active: false }
    getAccountsMock.mockResolvedValue([technician, inactiveTechnician])
    render(withAuth(<TechnicianAccountsPage />))

    await user.click(await screen.findByRole('button', { name: 'Restore secondtech' }))
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(restoreAccountMock).not.toHaveBeenCalled()
    expect(screen.getByText('Inactive', { selector: 'span' })).toBeTruthy()
  })

  it('restores an inactive account and updates its status', async () => {
    const user = userEvent.setup()
    const inactiveTechnician = { ...secondTechnician, is_active: false }
    const restoredTechnician = { ...secondTechnician, is_active: true }
    getAccountsMock.mockResolvedValue([technician, inactiveTechnician])
    restoreAccountMock.mockResolvedValue(restoredTechnician)
    render(withAuth(<TechnicianAccountsPage />))

    await user.click(await screen.findByRole('button', { name: 'Restore secondtech' }))
    expect(screen.getByText(/will be able to sign in again/i)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Restore account' }))

    await waitFor(() => expect(restoreAccountMock).toHaveBeenCalledWith(2))
    expect(await screen.findAllByText('Active', { selector: 'span' })).toHaveLength(2)
    expect((await screen.findByRole('status')).textContent).toContain('secondtech was restored.')
  })

  it('shows an error when account restoration fails', async () => {
    const user = userEvent.setup()
    const inactiveTechnician = { ...secondTechnician, is_active: false }
    getAccountsMock.mockResolvedValue([technician, inactiveTechnician])
    restoreAccountMock.mockRejectedValue(new Error('Restoration failed.'))
    render(withAuth(<TechnicianAccountsPage />))

    await user.click(await screen.findByRole('button', { name: 'Restore secondtech' }))
    await user.click(screen.getByRole('button', { name: 'Restore account' }))

    expect((await screen.findByRole('alert')).textContent).toContain('Restoration failed.')
    expect(screen.getByRole('alertdialog')).toBeTruthy()
  })
})
