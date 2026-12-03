// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CurrentUser } from '../features/auth/api'
import { AuthContext, type AuthState } from '../features/auth/AuthContext'
import * as api from '../features/importExport/api'
import EquipmentSpreadsheetImport from '../features/importExport/components/EquipmentSpreadsheetImport'
import * as maintenanceApi from '../features/maintenance/api'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const technician: CurrentUser = {
  id: 7, username: 'tech', first_name: 'Tess', last_name: 'Tech', email: 'tech@example.test', role: 'TECHNICIAN', role_label: 'Technician',
}
const administrator: CurrentUser = { ...technician, id: 9, username: 'admin', role: 'ADMINISTRATOR', role_label: 'Administrator' }

function summary(overrides: Partial<api.ImportSummary['totals']> = {}, extra: Partial<api.ImportSummary> = {}): api.ImportSummary {
  return {
    totals: { rows: 4, added: 4, skipped: 0, rejected: 0, repairs: 0, ...overrides },
    categories_created: ['Lab Kits'],
    types_created: [{ category: 'Lab Kits', name: 'Digital' }],
    sheets: [{ name: 'Lab Kits', added: 4, skipped: 0, rejected: 0 }],
    groups: [{ category: 'Lab Kits', type: 'Digital', added: 4, skipped: 0 }],
    flagged: [],
    rejected: [],
    ...extra,
  }
}

function renderPanel(user: CurrentUser | null = technician) {
  const auth = { user, status: 'ready', error: '' } as AuthState
  render(<AuthContext.Provider value={auth}><EquipmentSpreadsheetImport /></AuthContext.Provider>)
}

const fileA = new File(['a'], 'equipment-a.xlsx')
const fileB = new File(['b'], 'equipment-b.xlsx')

function chooseFile(file: File) {
  fireEvent.change(screen.getByLabelText('Workbook (.xlsx)'), { target: { files: [file] } })
}

const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const count = (label: string) => screen.getByText(label).nextElementSibling?.textContent
const confirmHint = () => {
  const id = button('Confirm Import').getAttribute('aria-describedby')
  return id ? document.getElementById(id)?.textContent : null
}

async function validated(file = fileA) {
  chooseFile(file)
  fireEvent.click(button('Validate'))
  await screen.findByRole('heading', { name: 'Preview' })
}

describe('Equipment spreadsheet import', () => {
  it('disables Validate and Confirm until a file is chosen', () => {
    renderPanel()

    expect(button('Validate').disabled).toBe(true)
    expect(button('Confirm Import').disabled).toBe(true)
    expect(screen.getByText(/Uses the Category column, or the sheet name if there is none\./)).toBeTruthy()

    chooseFile(fileA)

    expect(confirmHint()).toBe('Click Validate to check the workbook.')
  })

  it('validates the chosen file and shows the preview', async () => {
    const validate = vi.spyOn(api, 'validateImport').mockResolvedValue(summary({ added: 3, skipped: 1 }, {
      groups: [{ category: 'Lab Kits', type: 'Digital', added: 3, skipped: 1 }],
    }))
    const confirm = vi.spyOn(api, 'confirmImport')
    renderPanel()

    await validated()

    expect(validate).toHaveBeenCalledWith(fileA, undefined, expect.any(AbortSignal))
    expect(count('To add')).toBe('3')
    expect(count('Already in inventory')).toBe('1')
    expect(count('Rejected')).toBe('0')
    const perType = screen.getByRole('list', { name: 'Added per type' })
    expect(within(perType).getByText('Lab Kits · Digital: 3')).toBeTruthy()
    expect(confirm).not.toHaveBeenCalled()
    expect(button('Confirm Import').disabled).toBe(false)
  })

  it('requires validating again after the file changes', async () => {
    vi.spyOn(api, 'validateImport').mockResolvedValue(summary())
    renderPanel()

    await validated(fileA)
    chooseFile(fileB)

    expect(button('Confirm Import').disabled).toBe(true)
    expect(screen.queryByRole('heading', { name: 'Preview' })).toBeNull()
    expect(button('Validate').disabled).toBe(false)
  })

  it('disables Confirm when nothing would be added', async () => {
    vi.spyOn(api, 'validateImport').mockResolvedValue(summary({ added: 0, skipped: 4 }, { groups: [] }))
    renderPanel()

    await validated()

    expect(button('Confirm Import').disabled).toBe(true)
    expect(confirmHint()).toBe('Nothing new to add from this workbook.')
  })

  it('asks for a repair technician when the preview has repairs', async () => {
    vi.spyOn(api, 'validateImport').mockResolvedValue(summary({ repairs: 2 }))
    vi.spyOn(maintenanceApi, 'fetchMaintenanceTechnicians').mockResolvedValue([
      { id: 7, username: 'tech', first_name: 'Tess', last_name: 'Tech' },
      { id: 8, username: 'other', first_name: 'Omar', last_name: 'Other' },
    ])
    renderPanel(administrator)

    await validated()
    const select = await screen.findByLabelText('Assign repairs to') as HTMLSelectElement
    await waitFor(() => expect(select.options).toHaveLength(3))

    expect(select.value).toBe('')
    expect(button('Confirm Import').disabled).toBe(true)
    expect(confirmHint()).toBe('Choose a technician for the 2 repair records.')
    fireEvent.change(select, { target: { value: '8' } })
    expect(button('Confirm Import').disabled).toBe(false)
    expect(confirmHint()).toBeNull()
  })

  it('says so when there are no active technicians for the repairs', async () => {
    vi.spyOn(api, 'validateImport').mockResolvedValue(summary({ repairs: 1 }))
    vi.spyOn(maintenanceApi, 'fetchMaintenanceTechnicians').mockResolvedValue([])
    renderPanel(administrator)

    await validated()

    await waitFor(() => expect(confirmHint())
      .toBe('No active technicians. Add a Technician account before importing repairs.'))
    expect(screen.queryByLabelText('Assign repairs to')).toBeNull()
    expect(button('Confirm Import').disabled).toBe(true)
  })

  it('lists added counts by category and type', async () => {
    vi.spyOn(api, 'validateImport').mockResolvedValue(summary({}, {
      groups: [{ category: 'Computers', type: 'Laptop', added: 4, skipped: 0 }],
    }))
    renderPanel()

    await validated()

    const perType = screen.getByRole('list', { name: 'Added per type' })
    expect(within(perType).getByText('Computers · Laptop: 4')).toBeTruthy()
  })

  it('defaults the repair technician to the signed-in Technician', async () => {
    vi.spyOn(api, 'validateImport').mockResolvedValue(summary({ repairs: 1 }))
    vi.spyOn(maintenanceApi, 'fetchMaintenanceTechnicians').mockResolvedValue([
      { id: 7, username: 'tech', first_name: 'Tess', last_name: 'Tech' },
    ])
    renderPanel(technician)

    await validated()
    const select = await screen.findByLabelText('Assign repairs to') as HTMLSelectElement

    await waitFor(() => expect(select.value).toBe('7'))
    expect(button('Confirm Import').disabled).toBe(false)
  })

  it('confirms once and shows the final summary', async () => {
    vi.spyOn(api, 'validateImport').mockResolvedValue(summary({ repairs: 1 }))
    vi.spyOn(maintenanceApi, 'fetchMaintenanceTechnicians').mockResolvedValue([
      { id: 7, username: 'tech', first_name: 'Tess', last_name: 'Tech' },
    ])
    let resolve!: (value: api.ImportSummary) => void
    const confirm = vi.spyOn(api, 'confirmImport').mockReturnValue(new Promise(done => { resolve = done }))
    renderPanel(technician)
    await validated()
    await waitFor(() => expect(button('Confirm Import').disabled).toBe(false))

    fireEvent.click(button('Confirm Import'))
    fireEvent.click(button('Confirm Import'))

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledWith(fileA, 7, expect.any(AbortSignal))
    expect(screen.getByRole('status').textContent).toBe('Importing…')
    resolve(summary({ repairs: 1 }, {
      flagged: [{
        sheet: 'Lab Kits', row: 3, name: 'Digital Kit', asset_identifier: 'EMS-000123',
        reason: 'On loan in spreadsheet — check out to the borrower.',
      }],
      rejected: [{ sheet: 'Lab Kits', row: 6, reason: "Unknown status 'BROKEN'." }],
    }))

    await screen.findByRole('heading', { name: 'Import complete' })
    expect(screen.getByRole('status').textContent).toBe('Imported 4 assets.')
    expect(count('Added')).toBe('4')
    const onLoan = screen.getByRole('list', { name: 'On loan in spreadsheet' })
    expect(within(onLoan).getByText('Lab Kits, row 3: Digital Kit (EMS-000123)')).toBeTruthy()
    const rejected = screen.getByRole('list', { name: 'Rejected rows' })
    expect(within(rejected).getByText("Lab Kits, row 6: Unknown status 'BROKEN'.")).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'New categories' })).getByText('Lab Kits')).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'New equipment types' })).getByText('Lab Kits · Digital')).toBeTruthy()
    expect(button('Confirm Import').disabled).toBe(true)
  })

  it('disables Cancel while the import is running', async () => {
    vi.spyOn(api, 'validateImport').mockResolvedValue(summary())
    vi.spyOn(api, 'confirmImport').mockReturnValue(new Promise(() => {}))
    renderPanel()
    await validated()

    fireEvent.click(button('Confirm Import'))

    expect(screen.getByRole('status').textContent).toBe('Importing…')
    expect(button('Cancel').disabled).toBe(true)
  })

  it('lets the same file be chosen again after editing it', async () => {
    vi.spyOn(api, 'validateImport').mockResolvedValue(summary())
    renderPanel()
    const input = screen.getByLabelText('Workbook (.xlsx)') as HTMLInputElement
    await userEvent.upload(input, fileA)
    fireEvent.click(button('Validate'))
    await screen.findByRole('heading', { name: 'Preview' })

    await userEvent.upload(input, fileA)

    expect(screen.queryByRole('heading', { name: 'Preview' })).toBeNull()
    expect(button('Validate').disabled).toBe(false)
  })

  it('shows request errors as an alert and keeps the file', async () => {
    vi.spyOn(api, 'validateImport').mockRejectedValue(
      new api.ImportRequestError(400, 'The file is not a readable .xlsx workbook.'),
    )
    renderPanel()

    chooseFile(fileA)
    fireEvent.click(button('Validate'))

    expect((await screen.findByRole('alert')).textContent).toBe('The file is not a readable .xlsx workbook.')
    expect(screen.getByText('equipment-a.xlsx')).toBeTruthy()
    expect(button('Validate').disabled).toBe(false)
  })

  it('Cancel clears the file and summary', async () => {
    vi.spyOn(api, 'validateImport').mockResolvedValue(summary())
    renderPanel()
    await validated()

    fireEvent.click(button('Cancel'))

    expect(screen.queryByRole('heading', { name: 'Preview' })).toBeNull()
    expect(screen.queryByText('equipment-a.xlsx')).toBeNull()
    expect(button('Validate').disabled).toBe(true)
  })
})
