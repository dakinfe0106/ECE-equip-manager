// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CertificationOption } from '../features/assets/api'
import BorrowerDetailsModal from '../features/borrowers/components/BorrowerDetailsModal'
import type { BorrowerDetailsViewModel } from '../features/borrowers/types'

const whmis: CertificationOption = { certification_id: 1, name: 'WHMIS' }
const eceSafety: CertificationOption = { certification_id: 2, name: 'ECE Safety' }
const catalog = [eceSafety, whmis]

const borrower: BorrowerDetailsViewModel = {
  borrower_id: 42,
  borrower_name: 'Jordan Smith',
  unb_id: '0000142',
  certifications: [whmis],
}

function renderModal(
  props: Partial<React.ComponentProps<typeof BorrowerDetailsModal>> = {},
) {
  return render(
    <BorrowerDetailsModal
      borrower={borrower}
      certificationOptions={catalog}
      onClose={() => {}}
      onManageDamageFlags={() => {}}
      onSave={vi.fn().mockResolvedValue(undefined)}
      {...props}
    />,
  )
}

afterEach(cleanup)

describe('Borrower certifications in the details modal', () => {
  it('shows every catalog certification and marks the assigned ones', () => {
    renderModal()

    const group = screen.getByRole('group', { name: 'Certifications' })
    expect(group).toBeTruthy()
    expect(
      screen.getByRole('button', { name: 'WHMIS' }).getAttribute('aria-pressed'),
    ).toBe('true')
    expect(
      screen.getByRole('button', { name: 'ECE Safety' }).getAttribute('aria-pressed'),
    ).toBe('false')
  })

  it('keeps Save Changes disabled until something changes', async () => {
    const user = userEvent.setup()
    renderModal()

    const save = screen.getByRole('button', { name: 'Save Changes' })
    expect((save as HTMLButtonElement).disabled).toBe(true)

    await user.click(screen.getByRole('button', { name: 'ECE Safety' }))
    expect((save as HTMLButtonElement).disabled).toBe(false)

    await user.click(screen.getByRole('button', { name: 'ECE Safety' }))
    expect((save as HTMLButtonElement).disabled).toBe(true)
  })

  it('supports assigning multiple certifications and sends the full set', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderModal({ onSave })

    await user.click(screen.getByRole('button', { name: 'ECE Safety' }))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(onSave).toHaveBeenCalledOnce()
    expect(onSave).toHaveBeenCalledWith({
      display_name: 'Jordan Smith',
      certification_ids: [1, 2],
    })
  })

  it('removes a certification and sends the remaining set', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderModal({ onSave })

    await user.click(screen.getByRole('button', { name: 'WHMIS' }))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(onSave).toHaveBeenCalledWith({ display_name: 'Jordan Smith', certification_ids: [] })
  })

  it('does not send certification_ids when only the name changed', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderModal({ onSave })

    const nameInput = screen.getByLabelText('Borrower Name *')
    await user.clear(nameInput)
    await user.type(nameInput, 'Jordana Smith')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(onSave).toHaveBeenCalledWith({ display_name: 'Jordana Smith' })
  })

  it('shows a success message after saving', async () => {
    const user = userEvent.setup()
    renderModal()

    await user.click(screen.getByRole('button', { name: 'ECE Safety' }))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(await screen.findByText('Your changes have been saved successfully.')).toBeTruthy()
  })

  it('shows the save error and keeps the selection when saving fails', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockRejectedValue(new Error('Could not save borrower changes.'))
    renderModal({ onSave })

    await user.click(screen.getByRole('button', { name: 'ECE Safety' }))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not save borrower changes.',
    )
    expect(
      screen.getByRole('button', { name: 'ECE Safety' }).getAttribute('aria-pressed'),
    ).toBe('true')
  })

  it('shows an empty state when the catalog has no certifications', () => {
    renderModal({ certificationOptions: [], borrower: { ...borrower, certifications: [] } })

    expect(screen.getByText('No certifications have been created yet.')).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Certifications' })).toBeNull()
  })

  it('shows a loading message while the catalog loads and keeps assigned names visible', () => {
    renderModal({
      certificationOptions: undefined,
      onRetryCertificationOptions: () => {},
    })

    expect(screen.getByText('Loading certifications…')).toBeTruthy()
    expect(screen.getByText('WHMIS')).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Certifications' })).toBeNull()
  })

  it('shows an error with a retry button when the catalog fails to load', async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    renderModal({
      certificationOptions: undefined,
      certificationOptionsError: 'Certification lookup failed (500).',
      onRetryCertificationOptions: onRetry,
    })

    expect(screen.getByRole('alert').textContent).toContain(
      'Certification lookup failed (500).',
    )
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('does not offer chips while the borrower certifications are unavailable', () => {
    renderModal({ borrower: { ...borrower, certifications: undefined } })

    expect(screen.getByText('Certification information unavailable.')).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Certifications' })).toBeNull()
  })

  it('keeps assigned certifications selected after the borrower data refreshes', async () => {
    const user = userEvent.setup()
    const { rerender } = renderModal()

    await user.click(screen.getByRole('button', { name: 'ECE Safety' }))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    rerender(
      <BorrowerDetailsModal
        borrower={{ ...borrower, certifications: [whmis, eceSafety] }}
        certificationOptions={catalog}
        onClose={() => {}}
        onManageDamageFlags={() => {}}
        onSave={vi.fn().mockResolvedValue(undefined)}
      />,
    )

    expect(
      screen.getByRole('button', { name: 'ECE Safety' }).getAttribute('aria-pressed'),
    ).toBe('true')
    expect(
      (screen.getByRole('button', { name: 'Save Changes' }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })
})
