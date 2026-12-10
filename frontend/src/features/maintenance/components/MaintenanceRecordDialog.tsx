import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  createMaintenanceRecord,
  describeMaintenanceError,
  fetchAvailableMaintenanceAssets,
  fetchMaintenanceTechnicians,
  maintenanceTypeLabels,
  maintenanceTypes,
  updateMaintenanceRecord,
  type MaintenancePriority,
  type MaintenanceRecord,
  type MaintenanceTechnician,
  type MaintenanceType,
  type MaintenanceUpdate,
} from '../api'
import type { AssetRecord } from '../../assets/api'

interface PreselectedMaintenanceAsset {
  asset_id: number
  asset_identifier: string
  name: string
}

interface MaintenanceRecordDialogProps {
  mode: 'create' | 'details'
  record?: MaintenanceRecord
  canEdit?: boolean
  onClose: () => void
  onCreated: () => void
  onUpdated?: (updated: MaintenanceRecord) => void
  onComplete?: () => void
  preselectedAsset?: PreselectedMaintenanceAsset
  // Why the asset is preselected: a damaged return (default) or Start Maintenance in Asset Details.
  preselectedFrom?: 'return' | 'asset'
}

const priorities: MaintenancePriority[] = ['Low', 'Medium', 'High', 'Urgent']

function localDate(): string {
  const today = new Date()
  const month = String(today.getMonth() + 1).padStart(2, '0')
  const day = String(today.getDate()).padStart(2, '0')
  return `${today.getFullYear()}-${month}-${day}`
}

function displayTechnician(technician: MaintenanceTechnician): string {
  return (
    [technician.first_name, technician.last_name].filter(Boolean).join(' ')
    || technician.username
  )
}

function badgeClass(value: string): string {
  if (value === 'Completed' || value === 'Low') {
    return 'bg-success-soft text-success'
  }
  if (value === 'Urgent' || value === 'High') {
    return 'bg-danger-soft text-danger'
  }
  return 'bg-warning-soft text-warning'
}

export default function MaintenanceRecordDialog({
  mode,
  record,
  canEdit = false,
  onClose,
  onCreated,
  onUpdated,
  onComplete,
  preselectedAsset,
  preselectedFrom = 'return',
}: MaintenanceRecordDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const isCreate = mode === 'create'
  const isEditable = !isCreate && canEdit && record?.status === 'In Progress'
  const needsTechnicians = isCreate || isEditable
  const hasPreselectedAsset = Boolean(preselectedAsset)
  const [savedRecord, setSavedRecord] = useState<MaintenanceRecord>()
  const current = savedRecord ?? record

  const [assetSearch, setAssetSearch] = useState('')
  const [assets, setAssets] = useState<AssetRecord[]>([])
  const [technicians, setTechnicians] = useState<MaintenanceTechnician[]>([])
  const [selectedAssetId, setSelectedAssetId] = useState(
    preselectedAsset ? String(preselectedAsset.asset_id) : '',
  )
  const [selectedTechnicianId, setSelectedTechnicianId] = useState(
    String(record?.technician.id ?? ''),
  )
  const [maintenanceType, setMaintenanceType] = useState<MaintenanceType>(
    record?.maintenance_type ?? 'Repair',
  )
  const [priority, setPriority] = useState<MaintenancePriority>(
    record?.priority ?? 'Medium',
  )
  const [startDate, setStartDate] = useState(localDate)
  const [isLoadingAssets, setIsLoadingAssets] = useState(
    isCreate && !hasPreselectedAsset,
  )
  const [isLoadingTechnicians, setIsLoadingTechnicians] = useState(needsTechnicians)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open && typeof dialog.showModal === 'function') {
      dialog.showModal()
    }
    return () => {
      if (dialog?.open) dialog.close()
    }
  }, [])

  useEffect(() => {
    if (!isCreate || hasPreselectedAsset) return

    let isCurrent = true
    const timeout = window.setTimeout(() => {
      setIsLoadingAssets(true)
      fetchAvailableMaintenanceAssets(assetSearch)
        .then((availableAssets) => {
          if (isCurrent) setAssets(availableAssets)
        })
        .catch((error: unknown) => {
          if (isCurrent) {
            setAssets([])
            setErrorMessage(
              describeMaintenanceError(error, 'load available equipment'),
            )
          }
        })
        .finally(() => {
          if (isCurrent) setIsLoadingAssets(false)
        })
    }, assetSearch ? 250 : 0)

    return () => {
      isCurrent = false
      window.clearTimeout(timeout)
    }
  }, [assetSearch, isCreate, hasPreselectedAsset])

  useEffect(() => {
    if (!needsTechnicians) return
    let isCurrent = true
    fetchMaintenanceTechnicians()
      .then((activeTechnicians) => {
        if (isCurrent) {
          setTechnicians(activeTechnicians)
        }
      })
      .catch((error: unknown) => {
        if (isCurrent) {
          setErrorMessage(
            describeMaintenanceError(error, 'load active technicians'),
          )
        }
      })
      .finally(() => {
        if (isCurrent) setIsLoadingTechnicians(false)
      })

    return () => {
      isCurrent = false
    }
  }, [needsTechnicians])

  const changes: MaintenanceUpdate = {}
  if (current && maintenanceType !== current.maintenance_type) {
    changes.maintenance_type = maintenanceType
  }
  if (current && priority !== current.priority) changes.priority = priority
  if (current && Number(selectedTechnicianId) !== current.technician.id) {
    changes.technician_id = Number(selectedTechnicianId)
  }
  const hasChanges = Object.keys(changes).length > 0

  const requestClose = () => {
    if (hasChanges && !window.confirm('You have unsaved changes. Close without saving?')) {
      return
    }
    onClose()
  }

  const requestComplete = () => {
    if (
      hasChanges
      && !window.confirm('Discard unsaved edits and continue to completion?')
    ) {
      return
    }
    onComplete?.()
  }

  const submitCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const assetId = Number(selectedAssetId)
    const technicianId = Number(selectedTechnicianId)

    if (!assetId || !technicianId) {
      setErrorMessage(
        'Select equipment and a responsible technician.',
      )
      return
    }

    if (startDate > localDate()) {
      setErrorMessage('Start date cannot be in the future.')
      return
    }

    setIsSubmitting(true)
    setErrorMessage('')

    try {
      await createMaintenanceRecord({
        asset_id: assetId,
        technician_id: technicianId,
        maintenance_type: maintenanceType,
        priority,
        start_date: startDate,
      })
      onCreated()
    } catch (error) {
      setErrorMessage(
        describeMaintenanceError(error, 'create the maintenance record'),
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const submitEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!current || !hasChanges) return

    setIsSubmitting(true)
    setErrorMessage('')
    try {
      const updated = await updateMaintenanceRecord(current.maintenance_id, changes)
      setSavedRecord(updated)
      onUpdated?.(updated)
    } catch (error) {
      setErrorMessage(
        describeMaintenanceError(error, 'update the maintenance record'),
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const technicianOptions = technicians.some(
    (technician) => technician.id === current?.technician.id,
  ) || !current
    ? technicians
    : [current.technician, ...technicians]

  return (
    <dialog
      ref={dialogRef}
      className="m-auto max-h-[calc(100dvh-32px)] w-[min(700px,calc(100vw-32px))] overflow-y-auto rounded-[13px] border border-line bg-white p-0 text-body shadow-[0_24px_60px_rgb(15_27_45_/_28%)] backdrop:bg-[rgb(20_33_54_/_45%)]"
      aria-labelledby="maintenance-dialog-title"
      onCancel={(event) => {
        event.preventDefault()
        requestClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose()
      }}
    >
      <form onSubmit={isCreate ? submitCreate : submitEdit}>
        <header className="flex items-start justify-between gap-4 border-b border-divider px-6 py-5">
          <div>
            <p className="m-0 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">
              {isCreate ? 'New record' : `Maintenance record · ${record?.maintenance_id}`}
            </p>
            <h2
              className="mb-0 mt-1 text-[19px] font-bold text-heading"
              id="maintenance-dialog-title"
            >
              {isCreate ? 'New Maintenance' : record?.asset.name}
            </h2>
          </div>
          <button
            type="button"
            className="rounded-lg border border-input bg-white px-3 py-1 text-lg text-muted hover:bg-page"
            aria-label="Close maintenance dialog"
            onClick={requestClose}
          >
            ×
          </button>
        </header>

        <div className="grid grid-cols-2 gap-4 px-6 py-5 max-[600px]:grid-cols-1">
          {savedRecord && !hasChanges && (
            <p
              className="col-span-full m-0 rounded-lg border border-success/20 bg-success-soft px-3 py-2 text-[12px] text-success"
              role="status"
            >
              <strong>Maintenance record updated.</strong> Your changes have been saved successfully.
            </p>
          )}
          {isCreate ? (
            <>
              {preselectedAsset ? (
                <div className="col-span-full flex flex-col gap-1.5 text-[11px]">
                  <span className="font-semibold text-muted">
                    {preselectedFrom === 'return' ? 'Returned equipment' : 'Equipment'}
                  </span>
                  <div className="min-h-10 rounded-lg border border-input bg-page px-3 py-2.5 text-[12px] text-body">
                    {preselectedAsset.asset_identifier} · {preselectedAsset.name}
                  </div>
                  {preselectedFrom === 'return' && (
                    <span className="text-[10px] font-normal text-muted">
                      This equipment was returned as damaged and is already marked
                      Under Maintenance.
                    </span>
                  )}
                </div>
              ) : (
                <>
                  <label className="flex flex-col gap-1.5 text-[11px] font-semibold text-body">
                    <span>Search available equipment by Asset ID *</span>
                    <input
                      className="min-h-10 rounded-lg border border-input px-3 text-[12px] font-normal"
                      value={assetSearch}
                      onChange={(event) => {
                        setAssetSearch(event.target.value)
                        setSelectedAssetId('')
                        setErrorMessage('')
                      }}
                      placeholder="Search Asset ID..."
                      autoComplete="off"
                    />
                  </label>
                  <label className="flex flex-col gap-1.5 text-[11px] font-semibold text-body">
                    <span>Equipment *</span>
                    <select
                      className="min-h-10 rounded-lg border border-input bg-white px-3 text-[12px] font-normal"
                      required
                      value={selectedAssetId}
                      onChange={(event) => setSelectedAssetId(event.target.value)}
                      disabled={isLoadingAssets}
                    >
                      <option value="">
                        {isLoadingAssets ? 'Loading available equipment…' : 'Select equipment'}
                      </option>
                      {assets.map((asset) => (
                        <option key={asset.asset_id} value={asset.asset_id}>
                          {asset.asset_identifier} · {asset.name}
                        </option>
                      ))}
                    </select>
                    {!isLoadingAssets && assets.length === 0 && (
                      <span className="font-normal text-muted">
                        No available equipment matches this search.
                      </span>
                    )}
                  </label>
                </>
              )}
            </>
          ) : record ? (
            <>
              <ReadOnlyField label="Asset ID" value={record.asset.asset_identifier} />
              <ReadOnlyField label="Equipment" value={record.asset.name} />
              <ReadOnlyField
                label="Equipment Type"
                value={record.asset.equipment_type}
              />
            </>
          ) : null}
          {isCreate || isEditable ? (
            <>
              <label className="flex flex-col gap-1.5 text-[11px] font-semibold text-body">
                <span>Maintenance Type *</span>
                <select
                  className="min-h-10 rounded-lg border border-input bg-white px-3 text-[12px] font-normal"
                  value={maintenanceType}
                  onChange={(event) => {
                    const selectedType = maintenanceTypes.find(
                      (type) => type === event.target.value,
                    )
                    if (selectedType) setMaintenanceType(selectedType)
                  }}
                >
                  {maintenanceTypes.map((type) => (
                    <option key={type} value={type}>
                      {maintenanceTypeLabels[type]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1.5 text-[11px] font-semibold text-body">
                <span>Priority *</span>
                <select
                  className="min-h-10 rounded-lg border border-input bg-white px-3 text-[12px] font-normal"
                  value={priority}
                  onChange={(event) => {
                    const selectedPriority = priorities.find(
                      (value) => value === event.target.value,
                    )
                    if (selectedPriority) setPriority(selectedPriority)
                  }}
                >
                  {priorities.map((value) => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1.5 text-[11px] font-semibold text-body">
                <span>Responsible Technician *</span>
                <select
                  className="min-h-10 rounded-lg border border-input bg-white px-3 text-[12px] font-normal"
                  required
                  value={selectedTechnicianId}
                  onChange={(event) => setSelectedTechnicianId(event.target.value)}
                  disabled={isLoadingTechnicians}
                >
                  <option value="">
                    {isLoadingTechnicians ? 'Loading technicians…' : 'Select a technician'}
                  </option>
                  {technicianOptions.map((technician) => (
                    <option key={technician.id} value={technician.id}>
                      {displayTechnician(technician)}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : current ? (
            <>
              <ReadOnlyField
                label="Maintenance Type"
                value={maintenanceTypeLabels[current.maintenance_type]}
              />
              <ReadOnlyField label="Priority" value={current.priority} badge />
              <ReadOnlyField
                label="Responsible Technician"
                value={displayTechnician(current.technician)}
              />
            </>
          ) : null}
          {isCreate ? (
            <label className="flex flex-col gap-1.5 text-[11px] font-semibold text-body">
              <span>Start Date *</span>
              <input
                className="min-h-10 rounded-lg border border-input px-3 text-[12px] font-normal"
                type="date"
                required
                max={localDate()}
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
              />
            </label>
          ) : current ? (
            <>
              <ReadOnlyField label="Start Date" value={current.start_date} />
              <ReadOnlyField label="Completion Date" value={current.end_date ?? 'Not completed'} />
              <div className="col-span-full flex items-center gap-2">
                <span className={`rounded-full px-3 py-1 text-[10px] font-semibold ${badgeClass(current.status)}`}>
                  {current.status}
                </span>
                <span className={`rounded-full px-3 py-1 text-[10px] font-semibold ${badgeClass(current.priority)}`}>
                  {current.priority} priority
                </span>
              </div>
            </>
          ) : null}

          {errorMessage && (
            <p
              className="col-span-full m-0 rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-[12px] text-danger"
              role="alert"
            >
              {errorMessage}
            </p>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-divider px-6 py-4">
          <button
            className="min-h-9 rounded-lg border border-input bg-white px-4 text-[12px] font-semibold text-body hover:bg-page"
            type="button"
            disabled={isSubmitting}
            onClick={requestClose}
          >
            Close
          </button>

          {isCreate ? (
            <button
              className="min-h-9 rounded-lg bg-primary px-4 text-[12px] font-semibold text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
              type="submit"
              disabled={
                isSubmitting
                || isLoadingAssets
                || isLoadingTechnicians
                || !selectedAssetId
                || !selectedTechnicianId
              }
            >
              {isSubmitting ? 'Saving…' : 'Save Maintenance'}
            </button>
          ) : isEditable ? (
            <button
              className="min-h-9 rounded-lg bg-primary px-4 text-[12px] font-semibold text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
              type="submit"
              disabled={isSubmitting || isLoadingTechnicians || !hasChanges}
            >
              {isSubmitting ? 'Saving…' : 'Save Changes'}
            </button>
          ) : null}

          {!isCreate && record?.status === 'In Progress' && onComplete && (
            <button
              className="min-h-9 rounded-lg bg-primary px-4 text-[12px] font-semibold text-white hover:bg-primary-hover"
              type="button"
              onClick={requestComplete}
            >
              Complete Maintenance
            </button>
          )}
        </footer>
      </form>
    </dialog>
  )
}

function ReadOnlyField({
  label,
  value,
  badge = false,
}: {
  label: string
  value: string
  badge?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-[11px]">
      <span className="font-semibold text-muted">{label}</span>
      {badge ? (
        <span className={`w-fit rounded-full px-3 py-1 text-[10px] font-semibold ${badgeClass(value)}`}>
          {value}
        </span>
      ) : (
        <span className="break-words text-body">{value}</span>
      )}
    </div>
  )
}
