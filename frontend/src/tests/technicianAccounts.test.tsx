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
  updateTechnicianAccount,
  type TechnicianAccount,
} from '../features/users/api'

vi.mock('../features/users/api', () => ({
  createTechnicianAccount: vi.fn(),
  deactivateTechnicianAccount: vi.fn(),
  getTechnicianAccounts: vi.fn(),
  updateTechnicianAccount: vi.fn(),
  TechnicianAccountsError: class TechnicianAccountsError extends Error {
    status = 400
    fields: Record<string, string[]> = {}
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
const updateAccountMock = vi.mocked(updateTechnicianAccount)
const deactivateAccountMock = vi.mocked(deactivateTechnicianAccount)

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
    await user.selectOptions(screen.getByLabelText('Status'), 'inactive')
    expect(screen.getByText('No technician accounts match your search.')).toBeTruthy()
    await user.selectOptions(screen.getByLabelText('Status'), 'all')
    await user.type(screen.getByPlaceholderText(/search name/i), 'second')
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

  it('edits permitted technician account details while keeping username and role read-only', async () => {
    const user = userEvent.setup()
    const updated = {
      ...secondTechnician,
      first_name: 'Updated',
      last_name: 'Technician',
      email: 'updated@example.test',
    }
    updateAccountMock.mockResolvedValue(updated)
    render(withAuth(<TechnicianAccountsPage />))

    await user.click(await screen.findByRole('button', { name: 'Second Technician' }))
    expect(await screen.findByRole('heading', { name: 'Edit Technician' })).toBeTruthy()

    const firstName = screen.getByLabelText(/first name/i)
    const lastName = screen.getByLabelText(/last name/i)
    const email = screen.getByLabelText(/email address/i)
    const username = screen.getByLabelText(/username · read only/i)
    const role = screen.getByLabelText(/role · read only/i)

    expect(username).toHaveProperty('readOnly', true)
    expect(role).toHaveProperty('readOnly', true)
    await user.clear(firstName)
    await user.type(firstName, 'Updated')
    await user.clear(lastName)
    await user.type(lastName, 'Technician')
    await user.clear(email)
    await user.type(email, 'updated@example.test')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(updateAccountMock).toHaveBeenCalledWith(2, {
      first_name: 'Updated',
      last_name: 'Technician',
      email: 'updated@example.test',
    }))
    expect(await screen.findByText('updated@example.test')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('secondtech was updated successfully.')
  })

  it('confirms and deactivates another account while protecting the current account', async () => {
    const user = userEvent.setup()
    deactivateAccountMock.mockResolvedValue({ ...secondTechnician, is_active: false })
    render(withAuth(<TechnicianAccountsPage />))

    const deactivateButtons = await screen.findAllByRole('button', { name: 'Deactivate' })
    expect(deactivateButtons).toHaveLength(1)
    expect(screen.getByText('Current account')).toBeTruthy()
    await user.click(deactivateButtons[0])

    expect(screen.getByRole('alertdialog')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Deactivate account' }))
    await waitFor(() => expect(deactivateAccountMock).toHaveBeenCalledWith(2))
    expect(await screen.findByText('Inactive', { selector: 'span' })).toBeTruthy()
  })
})
