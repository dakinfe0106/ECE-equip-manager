// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import SettingsPage from '../pages/SettingsPage'
import { withAuth } from './authTestUtils'

const settingsApi = vi.hoisted(() => ({
  getTechnicianProfile: vi.fn(),
  updateTechnicianProfile: vi.fn(),
  changeTechnicianPassword: vi.fn(),
}))

vi.mock('../features/settings/api', () => ({
  ...settingsApi,
  SettingsRequestError: class SettingsRequestError extends Error {
    fields: Record<string, string[]>
    constructor(_status: number, message: string, fields: Record<string, string[]> = {}) {
      super(message)
      this.fields = fields
    }
  },
}))

const profile = {
  username: 'shoptech', first_name: 'Test', last_name: 'Technician',
  email: 'shoptech@example.test', role: 'TECHNICIAN' as const, role_label: 'Technician',
}

afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  settingsApi.getTechnicianProfile.mockResolvedValue(profile)
  settingsApi.updateTechnicianProfile.mockImplementation(async (draft) => ({ ...profile, ...draft }))
  settingsApi.changeTechnicianPassword.mockResolvedValue(undefined)
})

describe('Technician settings', () => {
  it('loads and saves editable profile fields while keeping username read-only', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter>{withAuth(<SettingsPage />)}</MemoryRouter>)

    const username = await screen.findByLabelText('Username') as HTMLInputElement
    expect(username.value).toBe('shoptech')
    expect(username.readOnly).toBe(true)
    await user.clear(screen.getByLabelText('First name'))
    await user.type(screen.getByLabelText('First name'), 'Updated')
    await user.clear(screen.getByLabelText(/Email address/))
    await user.type(screen.getByLabelText(/Email address/), 'updated@example.test')
    await user.click(screen.getByRole('button', { name: 'Save profile' }))

    await waitFor(() => expect(settingsApi.updateTechnicianProfile).toHaveBeenCalledWith({
      first_name: 'Updated', last_name: 'Technician', email: 'updated@example.test',
    }))
    expect((await screen.findByRole('status')).textContent).toContain('Your profile was saved.')
  })

  it('submits current and confirmed new passwords and shows the session policy', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter>{withAuth(<SettingsPage />)}</MemoryRouter>)
    await screen.findByLabelText('Username')

    await user.type(screen.getByLabelText('Current password'), 'current-secret')
    await user.type(screen.getByLabelText('New password'), 'new-secret')
    await user.type(screen.getByLabelText('Confirm new password'), 'new-secret')
    await user.click(screen.getByRole('button', { name: 'Change password' }))

    await waitFor(() => expect(settingsApi.changeTechnicianPassword).toHaveBeenCalledWith({
      current_password: 'current-secret', new_password: 'new-secret', confirm_password: 'new-secret',
    }))
    expect(await screen.findByText(/Five failed sign-in attempts within 15 minutes trigger a 15-minute cooldown/)).toBeTruthy()
  })
})
