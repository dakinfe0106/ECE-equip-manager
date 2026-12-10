// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BorrowerRequestError } from '../features/borrowers/api'
import BorrowerDetailsModal from '../features/borrowers/components/BorrowerDetailsModal'
import type { BorrowerDetailsViewModel } from '../features/borrowers/types'

const borrower: BorrowerDetailsViewModel = {
  borrower_id: 42,
  borrower_name: 'Jordan Smith',
  unb_id: '0000142',
  eligibility_status: 'unavailable',
  standing: 'overdue',
  active_loans_count: 1,
  certifications: [
    { certification_id: 1, name: 'Lab Safety' },
    { certification_id: 2, name: 'Electrical' },
  ],
  negligent_damage_flag: true,
}

afterEach(() => {
  cleanup()
})

describe('BorrowerDetailsModal', () => {
  it('renders backend-derived eligibility, standing, and active-loan count', () => {
    render(
      <BorrowerDetailsModal
        borrower={borrower}
        onClose={() => {}}
        onViewBorrowingRecords={() => {}}
        onManageDamageFlags={() => {}}
      />,
    )

    expect(screen.getByRole('dialog', { name: 'Jordan Smith' })).toBeTruthy()
    expect(screen.getByText(/Borrower details · UNB ID 0000142/)).toBeTruthy()
    expect(screen.getByText('0000142')).toBeTruthy()
    expect(screen.getByText('Overdue')).toBeTruthy()
    expect(screen.getByText('Unavailable')).toBeTruthy()
    expect(screen.getByText('1', { exact: true })).toBeTruthy()
    expect(screen.getByText(
      'Eligibility covers authorization, overdue loans, and reviewed damage. Required certifications are checked at checkout for the selected equipment type.',
    )).toBeTruthy()
    expect(screen.queryByText(/Legacy negligent damage indicator|Flag recorded|No flag recorded/)).toBeNull()
    expect(screen.getByRole('button', { name: /View Borrowing Records/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Manage Damage Flags' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeTruthy()
  })

  it('reports omitted data as unavailable and supplied empty or false values accurately', () => {
    render(
      <BorrowerDetailsModal
        borrower={{
          borrower_id: 42,
          borrower_name: 'Jordan Smith',
          unb_id: '0000142',
          negligent_damage_flag: false,
        }}
        onClose={() => {}}
        onViewBorrowingRecords={() => {}}
        onManageDamageFlags={() => {}}
      />,
    )

    expect(screen.getByText('Standing unavailable')).toBeTruthy()
    expect(screen.getByText('Eligibility status unavailable.')).toBeTruthy()
    expect(screen.getByText('Active loan count unavailable.')).toBeTruthy()
    expect(screen.queryByText(/certification record|overdue equipment|Flag recorded|No flag recorded/i)).toBeNull()
  })

  it('does not present certification records or loan details that the backend does not provide', () => {
    render(
      <BorrowerDetailsModal
        borrower={borrower}
        onClose={() => {}}
        onViewBorrowingRecords={() => {}}
        onManageDamageFlags={() => {}}
      />,
    )

    expect(screen.queryByText(/certification record|Oscilloscope|Thermal Camera/i)).toBeNull()
  })

  it('passes the borrower ID to each integration callback', async () => {
    const user = userEvent.setup()
    const onViewBorrowingRecords = vi.fn()
    const onManageDamageFlags = vi.fn()

    render(
      <BorrowerDetailsModal
        borrower={borrower}
        onClose={() => {}}
        onViewBorrowingRecords={onViewBorrowingRecords}
        onManageDamageFlags={onManageDamageFlags}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'View Borrowing Records' }))
    await user.click(screen.getByRole('button', { name: 'Manage Damage Flags' }))

    expect(onViewBorrowingRecords).toHaveBeenCalledOnce()
    expect(onViewBorrowingRecords).toHaveBeenCalledWith(42)
    expect(onManageDamageFlags).toHaveBeenCalledOnce()
    expect(onManageDamageFlags).toHaveBeenCalledWith(42)
  })

  it('traps focus, closes with Escape, and restores focus after closing', async () => {
    const user = userEvent.setup()
    const trigger = document.createElement('button')
    document.body.append(trigger)
    trigger.focus()
    const onClose = vi.fn()
    const { unmount } = render(
      <BorrowerDetailsModal
        borrower={borrower}
        onClose={onClose}
        onViewBorrowingRecords={() => {}}
        onManageDamageFlags={() => {}}
      />,
    )

    const closeButton = screen.getByRole('button', { name: 'Close borrower details' })
    expect(document.activeElement).toBe(closeButton)
    expect(closeButton.querySelector('svg path')?.getAttribute('d')).toBe('M18 6L6 18M6 6l12 12')
    expect(closeButton.className).toContain('text-[#637083]')
    expect(closeButton.className).toContain('hover:bg-[#eef2f7]')
    expect(closeButton.closest('[role="dialog"]')?.parentElement?.className).toContain('p-5')
    expect(closeButton.closest('[role="dialog"]')?.parentElement?.className).not.toContain('backdrop-blur')
    expect(screen.getByRole('dialog').querySelector('footer')?.className).toContain('min-h-[70px]')

    const saveButton = screen.getByRole('button', { name: 'Save Changes' })
    saveButton.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(closeButton)

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledOnce()

    unmount()
    expect(document.activeElement).toBe(trigger)
    trigger.remove()
  })

  it('closes from the close action and backdrop', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const { container } = render(
      <BorrowerDetailsModal
        borrower={borrower}
        onClose={onClose}
        onViewBorrowingRecords={() => {}}
        onManageDamageFlags={() => {}}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Close borrower details' }))
    expect(onClose).toHaveBeenCalledOnce()

    onClose.mockClear()
    fireEvent.mouseDown(container.firstElementChild!)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('disables the Save Changes button when no changes have been made', () => {
    render(
      <BorrowerDetailsModal
        borrower={borrower}
        onClose={() => {}}
        onManageDamageFlags={() => {}}
        onSave={() => {}}
      />,
    )

    const saveButton = screen.getByRole('button', { name: 'Save Changes' }) as HTMLButtonElement
    expect(saveButton.disabled).toBe(true)
  })

  it('edits a full multi-part borrower name without splitting it', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)

    render(
      <BorrowerDetailsModal
        borrower={borrower}
        onClose={() => {}}
        onManageDamageFlags={() => {}}
        onSave={onSave}
      />,
    )

    const borrowerNameInput = screen.getByRole('textbox', { name: /Borrower Name/i })
    const saveButton = screen.getByRole('button', { name: 'Save Changes' }) as HTMLButtonElement

    expect(saveButton.disabled).toBe(true)

    await user.clear(borrowerNameInput)
    await user.type(borrowerNameInput, 'Jonathan van der Meer')

    expect(saveButton.disabled).toBe(false)

    await user.click(saveButton)

    expect(onSave).toHaveBeenCalledOnce()
    expect(onSave).toHaveBeenCalledWith({ display_name: 'Jonathan van der Meer' })
    expect(await screen.findByText('Borrower updated')).toBeTruthy()
    expect(screen.getByText('Your changes have been saved successfully.')).toBeTruthy()
  })

  it('displays an error and prevents saving if the borrower name is empty or whitespace', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()

    render(
      <BorrowerDetailsModal
        borrower={borrower}
        onClose={() => {}}
        onManageDamageFlags={() => {}}
        onSave={onSave}
      />,
    )

    const borrowerNameInput = screen.getByRole('textbox', { name: /Borrower Name/i })
    const saveButton = screen.getByRole('button', { name: 'Save Changes' })

    await user.clear(borrowerNameInput)
    await user.type(borrowerNameInput, '   ')
    await user.click(saveButton)

    expect(screen.getByText('Enter a borrower name.')).toBeTruthy()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('displays an error message when saving fails', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockRejectedValue(new Error('Network error while updating.'))

    render(
      <BorrowerDetailsModal
        borrower={borrower}
        onClose={() => {}}
        onManageDamageFlags={() => {}}
        onSave={onSave}
      />,
    )

    const borrowerNameInput = screen.getByRole('textbox', { name: /Borrower Name/i })
    const saveButton = screen.getByRole('button', { name: 'Save Changes' })

    await user.clear(borrowerNameInput)
    await user.type(borrowerNameInput, 'Jonathan')
    await user.click(saveButton)

    expect(await screen.findByText('Network error while updating.')).toBeTruthy()
    expect(screen.queryByText('Your changes have been saved successfully.')).toBeNull()
  })

  it('displays backend validation errors when saving fails', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockRejectedValue(new BorrowerRequestError(400, {
      display_name: ['Enter a valid borrower name.'],
    }))

    render(
      <BorrowerDetailsModal
        borrower={borrower}
        onClose={() => {}}
        onManageDamageFlags={() => {}}
        onSave={onSave}
      />,
    )

    await user.clear(screen.getByRole('textbox', { name: /Borrower Name/i }))
    await user.type(screen.getByRole('textbox', { name: /Borrower Name/i }), 'Jordan Smith Updated')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(await screen.findByText('Enter a valid borrower name.')).toBeTruthy()
  })
})