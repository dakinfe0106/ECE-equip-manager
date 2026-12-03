// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, it, expect, vi } from 'vitest'
import AddBorrowerModal from '../features/borrowers/components/AddBorrowerModal'
import BorrowerDetailsModal from '../features/borrowers/components/BorrowerDetailsModal'
import { BorrowerRequestError } from '../features/borrowers/api'

afterEach(() => {
  cleanup()
})

describe('AddBorrowerModal', () => {
  it('renders all required fields and buttons', () => {
    const onClose = vi.fn()
    const onSave = vi.fn().mockResolvedValue(undefined)

    render(<AddBorrowerModal onClose={onClose} onSave={onSave} />)

    expect(screen.getByRole('heading', { name: /add borrower/i })).toBeTruthy()
    expect(screen.getByLabelText(/unb id \*/i)).toBeTruthy()
    expect(screen.getByLabelText(/borrower name \*/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /save/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /cancel/i })).toBeTruthy()
  })

  it('submits form successfully with valid inputs and trims whitespace', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const onSave = vi.fn().mockResolvedValue(undefined)

    render(<AddBorrowerModal onClose={onClose} onSave={onSave} />)

    await user.type(screen.getByLabelText(/unb id \*/i), '  998877  ')
    await user.type(screen.getByLabelText(/borrower name \*/i), '  Jane van der Doe  ')

    await user.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({
        unb_id: '998877',
        display_name: 'Jane van der Doe',
      })
      expect(onClose).toHaveBeenCalled()
    })
  })

  it('prevents submission when UNB ID or borrower name is only whitespace', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const onSave = vi.fn()

    render(<AddBorrowerModal onClose={onClose} onSave={onSave} />)

    await user.type(screen.getByLabelText(/unb id \*/i), '   ')
    await user.type(screen.getByLabelText(/borrower name \*/i), '   ')
    await user.click(screen.getByRole('button', { name: /^save$/i }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/enter a unb id/i)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('displays backend field errors (such as duplicate UNB ID) in the error banner', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const errorResponse = new BorrowerRequestError(400, {
      unb_id: ['A borrower with this UNB ID already exists.'],
    })
    const onSave = vi.fn().mockRejectedValue(errorResponse)

    render(<AddBorrowerModal onClose={onClose} onSave={onSave} />)

    await user.type(screen.getByLabelText(/unb id \*/i), '377665')
    await user.type(screen.getByLabelText(/borrower name \*/i), 'Test User')

    await user.click(screen.getByRole('button', { name: /^save$/i }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/a borrower with this unb id already exists/i)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes modal when cancel button is clicked or Escape is pressed', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const onSave = vi.fn()

    render(<AddBorrowerModal onClose={onClose} onSave={onSave} />)

    await user.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onClose).toHaveBeenCalledTimes(1)

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('traps focus, closes with Escape, and restores focus after unmount', () => {
    const trigger = document.createElement('button')
    document.body.append(trigger)
    trigger.focus()
    const onClose = vi.fn()
    const { unmount } = render(<AddBorrowerModal onClose={onClose} onSave={vi.fn()} />)
    const dialog = screen.getByRole('dialog')
    const focusableElements = dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
    )
    const firstFocusable = focusableElements[0]
    const lastFocusable = focusableElements[focusableElements.length - 1]

    expect(document.activeElement).toBe(firstFocusable)
    lastFocusable.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(firstFocusable)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledOnce()

    unmount()
    expect(document.activeElement).toBe(trigger)
    trigger.remove()
  })
})

describe('BorrowerDetailsModal - Manual Enrollment Badge', () => {
  const baseBorrower = {
    borrower_id: 1,
    borrower_name: 'Kobi Mensah',
    unb_id: '3519271',
  }

  it('displays the "Manually added" badge when is_manual_enrollment is true', () => {
    render(
      <BorrowerDetailsModal
        borrower={{ ...baseBorrower, is_manual_enrollment: true }}
        onClose={vi.fn()}
        onManageDamageFlags={vi.fn()}
      />
    )

    expect(screen.getByText(/manually added/i)).toBeTruthy()
  })

  it('hides the "Manually added" badge when is_manual_enrollment is false', () => {
    render(
      <BorrowerDetailsModal
        borrower={{ ...baseBorrower, is_manual_enrollment: false }}
        onClose={vi.fn()}
        onManageDamageFlags={vi.fn()}
      />
    )

    expect(screen.queryByText(/manually added/i)).toBeNull()
  })

  describe('certifications', () => {
    const whmis = { certification_id: 1, name: 'WHMIS' }
    const eceSafety = { certification_id: 2, name: 'ECE Safety' }

    async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
      await user.type(screen.getByLabelText(/unb id \*/i), '998877')
      await user.type(screen.getByLabelText(/borrower name \*/i), 'Jane Doe')
    }

    it('lets the technician pick several certifications and sends them with the new borrower', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockResolvedValue(undefined)
      render(
        <AddBorrowerModal
          onClose={() => {}}
          onSave={onSave}
          certificationOptions={[eceSafety, whmis]}
        />,
      )

      expect(screen.getByRole('group', { name: 'Certifications' })).toBeTruthy()
      await fillRequired(user)
      await user.click(screen.getByRole('button', { name: 'WHMIS' }))
      await user.click(screen.getByRole('button', { name: 'ECE Safety' }))
      await user.click(screen.getByRole('button', { name: /^save$/i }))

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith({
          unb_id: '998877',
          display_name: 'Jane Doe',
          certification_ids: [1, 2],
        })
      })
    })

    it('lets a selection be undone and then omits certification_ids', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockResolvedValue(undefined)
      render(
        <AddBorrowerModal
          onClose={() => {}}
          onSave={onSave}
          certificationOptions={[whmis]}
        />,
      )

      await fillRequired(user)
      const chip = screen.getByRole('button', { name: 'WHMIS' })
      await user.click(chip)
      expect(chip.getAttribute('aria-pressed')).toBe('true')
      await user.click(chip)
      expect(chip.getAttribute('aria-pressed')).toBe('false')
      await user.click(screen.getByRole('button', { name: /^save$/i }))

      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith({
          unb_id: '998877',
          display_name: 'Jane Doe',
        })
      })
    })

    it('shows an empty message when no certifications exist', () => {
      render(
        <AddBorrowerModal onClose={() => {}} onSave={vi.fn()} certificationOptions={[]} />,
      )

      expect(screen.getByText('No certifications have been created yet.')).toBeTruthy()
    })

    it('shows a loading message while the catalog loads', () => {
      render(
        <AddBorrowerModal
          onClose={() => {}}
          onSave={vi.fn()}
          onRetryCertificationOptions={() => {}}
        />,
      )

      expect(screen.getByText('Loading certifications…')).toBeTruthy()
    })

    it('shows an error with retry when the catalog fails to load, and still allows saving', async () => {
      const user = userEvent.setup()
      const onRetry = vi.fn()
      const onSave = vi.fn().mockResolvedValue(undefined)
      render(
        <AddBorrowerModal
          onClose={() => {}}
          onSave={onSave}
          certificationOptionsError="Certification lookup failed (500)."
          onRetryCertificationOptions={onRetry}
        />,
      )

      expect(screen.getByRole('alert').textContent).toContain('Certification lookup failed (500).')
      await user.click(screen.getByRole('button', { name: 'Retry' }))
      expect(onRetry).toHaveBeenCalledOnce()

      await fillRequired(user)
      await user.click(screen.getByRole('button', { name: /^save$/i }))
      await waitFor(() => expect(onSave).toHaveBeenCalledOnce())
    })

    it('shows a backend certification error from the save in the error banner', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockRejectedValue(
        new BorrowerRequestError(400, {
          certification_ids: ['Invalid pk "9" - object does not exist.'],
        }),
      )
      render(
        <AddBorrowerModal
          onClose={() => {}}
          onSave={onSave}
          certificationOptions={[whmis]}
        />,
      )

      await fillRequired(user)
      await user.click(screen.getByRole('button', { name: 'WHMIS' }))
      await user.click(screen.getByRole('button', { name: /^save$/i }))

      expect((await screen.findByRole('alert')).textContent).toContain('object does not exist')
    })
  })
})