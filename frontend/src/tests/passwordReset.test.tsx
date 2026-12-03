// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'
import ForgotPasswordPage from '../pages/ForgotPasswordPage'
import ResetPasswordPage from '../pages/ResetPasswordPage'

const resetApi = vi.hoisted(() => ({ requestPasswordReset: vi.fn(), confirmPasswordReset: vi.fn() }))

vi.mock('../features/auth/api', () => ({
  ...resetApi,
  AuthError: class AuthError extends Error {},
}))

afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  resetApi.requestPasswordReset.mockResolvedValue({ detail: 'If an active technician account uses that email, a reset link has been sent.' })
  resetApi.confirmPasswordReset.mockResolvedValue({ detail: 'Password reset successfully.' })
})

describe('Password recovery pages', () => {
  it('requests a reset using the saved email and keeps the response generic', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><ForgotPasswordPage /></MemoryRouter>)
    await user.type(screen.getByLabelText('Email address'), 'shoptech@example.test')
    await user.click(screen.getByRole('button', { name: 'Send reset link' }))

    await waitFor(() => expect(resetApi.requestPasswordReset).toHaveBeenCalledWith('shoptech@example.test'))
    expect((await screen.findByRole('status')).textContent).toContain('If an active technician account uses that email, a reset link has been sent.')
  })

  it('requires the email link and confirms a new password', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter initialEntries={['/reset-password?uid=encoded-id&token=one-time-token']}><ResetPasswordPage /></MemoryRouter>)
    await user.type(screen.getByLabelText('New password'), 'new-secret')
    await user.type(screen.getByLabelText('Confirm new password'), 'new-secret')
    await user.click(screen.getByRole('button', { name: 'Reset password' }))

    await waitFor(() => expect(resetApi.confirmPasswordReset).toHaveBeenCalledWith({
      uid: 'encoded-id', token: 'one-time-token', new_password: 'new-secret', confirm_password: 'new-secret',
    }))
    expect((await screen.findByRole('status')).textContent).toContain('Your password was reset.')
  })

  it('does not show a password form when the reset link is missing', () => {
    render(<MemoryRouter><ResetPasswordPage /></MemoryRouter>)
    expect(screen.getByRole('alert').textContent).toContain('This reset link is invalid or expired.')
    expect(screen.queryByLabelText('New password')).toBeNull()
  })
})
