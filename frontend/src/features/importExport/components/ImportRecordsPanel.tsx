import { useContext, useEffect, useRef, useState } from 'react'
import Panel from '../../../components/ui/Panel'
import { buttonClassNames } from '../../../components/ui/buttonStyles'
import { AuthContext } from '../../auth/AuthContext'
import { fetchMaintenanceTechnicians, type MaintenanceTechnician } from '../../maintenance/api'
import { confirmImport, ImportRequestError, validateImport, type ImportSummary } from '../api'
import ImportSummaryView from './ImportSummaryView'

const steps = ['Select type', 'Upload', 'Validate', 'Import'] as const
const IMPORT_FAILED = 'Could not import records. Please try again.'
const fieldClassName = 'min-h-[38px] w-full rounded-lg border border-input bg-white px-3 text-[12px] text-body focus-visible:outline-2 focus-visible:outline-primary disabled:bg-page disabled:text-muted'
const labelClassName = 'mb-[6px] block text-[10px] font-[650] text-muted'

type Phase = 'idle' | 'validating' | 'importing'

function technicianName(technician: MaintenanceTechnician): string {
  const name = `${technician.first_name} ${technician.last_name}`.trim()
  return name || technician.username
}

export default function ImportRecordsPanel() {
  const user = useContext(AuthContext)?.user ?? null
  const requestRef = useRef<AbortController | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [inputKey, setInputKey] = useState(0)
  const [preview, setPreview] = useState<ImportSummary | null>(null)
  const [result, setResult] = useState<ImportSummary | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState('')
  const [technicians, setTechnicians] = useState<MaintenanceTechnician[] | null>(null)
  const [technicianId, setTechnicianId] = useState('')

  useEffect(() => () => requestRef.current?.abort(), [])

  const reset = (next: File | null) => {
    requestRef.current?.abort()
    requestRef.current = null
    setFile(next)
    setPreview(null)
    setResult(null)
    setError('')
    setPhase('idle')
  }

  const loadTechnicians = async () => {
    try {
      const list = await fetchMaintenanceTechnicians()
      setTechnicians(list)
      if (user?.role === 'TECHNICIAN' && list.some(technician => technician.id === user.id)) {
        setTechnicianId(current => current || String(user.id))
      }
    } catch {
      setError('Could not load technicians. Please try again.')
    }
  }

  const repairs = preview?.totals.repairs ?? 0

  const run = async (kind: 'validate' | 'confirm') => {
    if (!file || requestRef.current) return
    const controller = new AbortController()
    requestRef.current = controller
    setPhase(kind === 'validate' ? 'validating' : 'importing')
    setError('')
    try {
      if (kind === 'validate') {
        const summary = await validateImport(file, undefined, controller.signal)
        if (controller.signal.aborted) return
        setPreview(summary)
        if (summary.totals.repairs > 0 && technicians === null) void loadTechnicians()
      } else {
        const summary = await confirmImport(file, repairs > 0 ? Number(technicianId) : undefined, controller.signal)
        if (controller.signal.aborted) return
        setResult(summary)
        setPreview(null)
      }
    } catch (reason: unknown) {
      if (controller.signal.aborted) return
      setError(reason instanceof ImportRequestError ? reason.message : IMPORT_FAILED)
    } finally {
      if (!controller.signal.aborted) {
        requestRef.current = null
        setPhase('idle')
      }
    }
  }

  const busy = phase !== 'idle'
  const canConfirm = !busy && preview !== null && result === null && preview.totals.added > 0
    && (repairs === 0 || technicianId !== '')
  const currentStep = result ? -1 : preview ? 3 : file ? 2 : 1

  return (
    <Panel label="Import records" className="pb-5">
      <ol aria-label="Import steps" className="m-0 flex list-none flex-wrap items-center justify-center gap-[10px] border-b border-line p-[22px] text-[10px] text-muted">
        {steps.map((step, index) => (
          <li key={step} aria-current={index === currentStep ? 'step' : undefined}
            className={`flex items-center gap-[6px] ${index === currentStep ? 'font-semibold text-primary' : ''}`}>
            <span aria-hidden="true" className="grid size-6 place-items-center rounded-full bg-primary text-[10px] font-semibold text-white">{index + 1}</span>
            {step}
          </li>
        ))}
      </ol>
      <div className="mx-auto w-full max-w-[590px] px-[22px] pt-6">
        <label htmlFor="import-record-type" className={labelClassName}>Record type</label>
        <select id="import-record-type" className={fieldClassName} disabled value="Assets">
          <option value="Assets">Assets</option>
        </select>

        <p id="import-workbook-label" className={`${labelClassName} mt-[18px]`}>Workbook (.xlsx)</p>
        <label className="flex min-h-[150px] cursor-pointer flex-col items-center justify-center rounded-[10px] border border-dashed border-input px-4 text-center text-muted focus-within:outline-2 focus-within:outline-primary">
          <input key={inputKey} type="file" accept=".xlsx" aria-labelledby="import-workbook-label" className="sr-only"
            disabled={busy} onChange={event => reset(event.target.files?.[0] ?? null)} />
          <strong className="text-[12px] text-body">{file ? file.name : 'Choose an Excel workbook'}</strong>
          <span className="mt-1 text-[10px]">Each sheet becomes a category. Borrower columns are not imported.</span>
        </label>

        {preview && repairs > 0 && (
          <div className="mt-[18px]">
            <label htmlFor="import-repair-technician" className={labelClassName}>Assign repairs to</label>
            <select id="import-repair-technician" className={fieldClassName} value={technicianId} disabled={busy}
              aria-describedby="import-repair-note" onChange={event => setTechnicianId(event.target.value)}>
              <option value="">Choose a technician</option>
              {(technicians ?? []).map(technician => (
                <option key={technician.id} value={String(technician.id)}>{technicianName(technician)}</option>
              ))}
            </select>
            <p id="import-repair-note" className="mt-1 mb-0 text-[10px] text-subtle">{repairs} rows are In Repair and will get an open Repair record.</p>
          </div>
        )}

        <div className="mt-[18px] min-h-5 text-[11px]">
          {phase === 'validating' && <p role="status" className="m-0 text-primary">Checking the workbook…</p>}
          {phase === 'importing' && <p role="status" className="m-0 text-primary">Importing…</p>}
          {!busy && result && <p role="status" className="m-0 text-success">Imported {result.totals.added} assets.</p>}
          {!busy && error && <p role="alert" className="m-0 text-danger">{error}</p>}
        </div>

        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <button type="button" className={buttonClassNames.secondary}
            onClick={() => { reset(null); setInputKey(key => key + 1) }}>Cancel</button>
          <button type="button" className={buttonClassNames.secondary} disabled={!file || busy}
            onClick={() => { void run('validate') }}>Validate</button>
          <button type="button" className={buttonClassNames.primary} disabled={!canConfirm}
            onClick={() => { void run('confirm') }}>Confirm Import</button>
        </div>

        {preview && <ImportSummaryView summary={preview} done={false} />}
        {result && <ImportSummaryView summary={result} done />}
      </div>
    </Panel>
  )
}
