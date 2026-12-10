
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from 'react'
import { useNavigate } from 'react-router'

import {
  AssetLookupError,
  archiveAsset,
  reactivateAsset,
  restoreAsset,
  retireAsset,
  updateAsset,
  type AssetRecord,
  type AssetUpdate,
} from '../api'

import { hasPermission } from '../../auth/api'
import { useAuth } from '../../auth/useAuth'
import Badge from '../../../components/ui/Badge'
import MaintenanceHistory from '../../maintenance/components/MaintenanceHistory'

interface AssetDetailsProps {
  asset: AssetRecord
  onClose: () => void
  onAssetUpdated: (asset: AssetRecord) => void
}

const statusClassNames: Record<AssetRecord['status'], string> = {
  Available: 'bg-[#def5e8] text-[#16864f]',
  On_Loan: 'bg-yellow-100 text-[#ad6b00]',
  Under_Maintenance: 'bg-[#fde2e2] text-[#bb4044]',
  Retired: 'bg-[#e8ebf0] text-[#5b6574]',
}

type LifecycleAction = 'retire' | 'reactivate' | 'archive' | 'restore'

interface PreselectedMaintenanceAsset {
  asset_id: number
  asset_identifier: string
  name: string
}

interface PendingAssetNavigation {
  path: string
  state?: { preselectedAsset: PreselectedMaintenanceAsset }
}

const lifecycleCopy: Record<
  LifecycleAction,
  {
    title: string
    body: string
    confirm: string
    success: (asset: AssetRecord) => string
    fallbackError: string
  }
> = {
  retire: {
    title: 'Retire this asset?',
    body: "It won't be available for checkout. Its lending and maintenance history is kept.",
    confirm: 'Confirm retire',
    success: (asset) => `${asset.asset_identifier} was retired.`,
    fallbackError: 'Could not retire this asset.',
  },
  reactivate: {
    title: 'Reactivate this asset?',
    body: 'It will become Available for checkout.',
    confirm: 'Confirm reactivate',
    success: (asset) =>
      `${asset.asset_identifier} was reactivated and is now Available.`,
    fallbackError: 'Could not reactivate this asset.',
  },
  archive: {
    title: 'Archive this asset?',
    body: 'It will be removed from active inventory. Its status and history will be preserved.',
    confirm: 'Confirm archive',
    success: (asset) => `${asset.asset_identifier} was archived.`,
    fallbackError: 'Could not archive this asset.',
  },
  restore: {
    title: 'Restore this asset?',
    body: 'It will return to inventory with its previous status and history.',
    confirm: 'Confirm restore',
    success: (asset) => `${asset.asset_identifier} was restored.`,
    fallbackError: 'Could not restore this asset.',
  },
}

function getErrorMessage(
  error: unknown,
  permissionMessage = 'Your account does not have permission to edit this asset.',
): string {
  if (error instanceof AssetLookupError && error.status === 403) {
    return permissionMessage
  }

  return error instanceof Error
    ? error.message
    : 'Could not save asset changes.'
}

export default function AssetDetails({
  asset,
  onClose,
  onAssetUpdated,
}: AssetDetailsProps) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const canEdit = hasPermission(user, 'inventory.change_asset')
  const canViewLending = hasPermission(user, 'lending.view_loan')
  const canViewMaintenance = hasPermission(
    user,
    'maintenance.view_maintenancerecord',
  )
  const canCheckout = hasPermission(user, 'lending.add_loan')
  const canStartMaintenance = hasPermission(
    user,
    'maintenance.add_maintenancerecord',
  )
  const dialogRef = useRef<HTMLDialogElement>(null)

  const [isEditing, setIsEditing] = useState(canEdit)
  const [isSaving, setIsSaving] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const [validationError, setValidationError] = useState('')
  const [showUnsavedWarning, setShowUnsavedWarning] = useState(false)
  const [pendingLifecycle, setPendingLifecycle] =
    useState<LifecycleAction | null>(null)
  const [pendingNavigation, setPendingNavigation] =
    useState<PendingAssetNavigation | null>(null)
  const [isChangingStatus, setIsChangingStatus] = useState(false)
  const [lifecycleError, setLifecycleError] = useState('')
  const lifecycleTriggerRef = useRef<HTMLButtonElement>(null)
  const lifecycleCancelRef = useRef<HTMLButtonElement>(null)
  const restoreLifecycleFocus = useRef(false)

  useEffect(() => {
    if (pendingLifecycle) {
      lifecycleCancelRef.current?.focus()
    } else if (!isChangingStatus && restoreLifecycleFocus.current) {
      restoreLifecycleFocus.current = false
      lifecycleTriggerRef.current?.focus()
    }
  }, [pendingLifecycle, isChangingStatus])

  const [draft, setDraft] = useState<AssetUpdate>({
    name: asset.name,
    serial_number: asset.serial_number,
    acquisition_date: asset.acquisition_date,
  })

  const certifications = asset.equipment_type.required_certifications

  const handleDialogClose = () => {
    onClose()
  }

  const isDirty =
    draft.name.trim() !== asset.name ||
    draft.serial_number.trim() !== asset.serial_number ||
    (draft.acquisition_date || null) !==
      (asset.acquisition_date || null)

  // Open and close the native dialog.
  useEffect(() => {
    const dialog = dialogRef.current

    if (dialog && !dialog.open && typeof dialog.showModal === 'function') {
      dialog.showModal()
    }
  }, [])

  const startEditing = () => {
    setDraft({
      name: asset.name,
      serial_number: asset.serial_number,
      acquisition_date: asset.acquisition_date,
    })

    setErrorMessage('')
    setStatusMessage('')
    setValidationError('')
    setShowUnsavedWarning(false)
    setIsEditing(true)
  }

  const handleAttemptClose = () => {
    if (isSaving || isChangingStatus) return

    if (isEditing && isDirty) {
      setShowUnsavedWarning(true)
      return
    }

    onClose()
  }

  const handleDiscardChanges = () => {
    const navigation = pendingNavigation
    setDraft({
      name: asset.name,
      serial_number: asset.serial_number,
      acquisition_date: asset.acquisition_date,
    })

    setShowUnsavedWarning(false)
    setValidationError('')
    setErrorMessage('')
    setPendingNavigation(null)
    onClose()
    if (navigation) {
      navigate(navigation.path, { state: navigation.state })
    }
  }

  const handleKeepEditing = () => {
    setShowUnsavedWarning(false)
    setPendingNavigation(null)
  }

  const requestNavigation = (
    path: string,
    state?: PendingAssetNavigation['state'],
  ) => {
    if (isEditing && isDirty) {
      setPendingNavigation({ path, state })
      setShowUnsavedWarning(true)
      return
    }

    onClose()
    navigate(path, { state })
  }

  const closeOnBackdropClick = (
    event: MouseEvent<HTMLDialogElement>,
  ) => {
    if (event.target === event.currentTarget) {
      handleAttemptClose()
    }
  }

  const handleSave = async (
    event: FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault()

    setValidationError('')
    setErrorMessage('')
    setStatusMessage('')

    if (!canEdit) {
      setErrorMessage(
        'Your account does not have permission to edit this asset.',
      )
      return
    }

    if (!draft.name.trim()) {
      setValidationError(
        'Asset Name cannot be empty or contain only spaces.',
      )
      return
    }

    if (!isDirty) return

    setIsSaving(true)

    try {
      const payload: AssetUpdate = {
        name: draft.name.trim(),
        serial_number: draft.serial_number.trim(),
        acquisition_date: draft.acquisition_date || null,
      }

      const updatedAsset = await updateAsset(
        asset.asset_id,
        payload,
      )

      onAssetUpdated(updatedAsset)

      setDraft({
        name: updatedAsset.name,
        serial_number: updatedAsset.serial_number,
        acquisition_date: updatedAsset.acquisition_date,
      })

      setIsEditing(false)
      setShowUnsavedWarning(false)

      setStatusMessage(
        `Changes saved for ${updatedAsset.asset_identifier}.`,
      )
    } catch (error) {
      setErrorMessage(getErrorMessage(error))
    } finally {
      setIsSaving(false)
    }
  }

  const canRetire = asset.status === 'Available'
  const parentIsArchived =
    Boolean(asset.equipment_type.is_deleted)
    || Boolean(asset.equipment_type.category.is_deleted)
  const workflowBlocker = asset.is_deleted
    ? 'Archived assets cannot be checked out or placed into maintenance.'
    : parentIsArchived
      ? 'Restore the equipment type and category before using this asset.'
      : asset.status === 'On_Loan'
        ? 'Return this asset before starting maintenance; it cannot be checked out while on loan.'
        : asset.status === 'Under_Maintenance'
          ? 'This asset is already under maintenance.'
          : asset.status === 'Retired'
            ? 'Reactivate this asset before checkout or maintenance.'
            : ''
  const operationsBusy =
    isSaving || isChangingStatus || pendingLifecycle !== null
  const canArchive =
    asset.status === 'Available' || asset.status === 'Retired'
  const restoreBlocker = asset.equipment_type.category.is_deleted
    ? 'Restore the category before restoring this asset.'
    : asset.equipment_type.is_deleted
      ? 'Restore the equipment type before restoring this asset.'
      : ''
  const lifecycleGuidance = asset.is_deleted
    ? restoreBlocker ||
      'This asset is archived and hidden from active inventory. Restoring it preserves its current operational status.'
    : asset.status === 'On_Loan'
      ? 'This asset has an open loan. Return it before archiving or retiring.'
      : asset.status === 'Under_Maintenance'
        ? 'This asset is under maintenance. Complete maintenance before archiving or retiring.'
        : asset.status === 'Retired'
          ? 'This asset is Retired and cannot be checked out. Reactivate it to make it Available, or archive it to remove it from active inventory.'
          : 'This asset is Available. Retire it to keep it visible but unavailable for checkout, or archive it to hide it from active inventory.'

  const requestLifecycleChange = (action: LifecycleAction) => {
    setLifecycleError('')
    setStatusMessage('')
    setPendingLifecycle(action)
  }

  const cancelLifecycleChange = () => {
    restoreLifecycleFocus.current = true
    setPendingLifecycle(null)
  }

  const confirmLifecycleChange = async () => {
    if (!pendingLifecycle) return
    const action = pendingLifecycle
    setIsChangingStatus(true)
    setLifecycleError('')

    try {
      const actions: Record<LifecycleAction, () => Promise<AssetRecord>> = {
        retire: () => retireAsset(asset.asset_id),
        reactivate: () => reactivateAsset(asset.asset_id),
        archive: () => archiveAsset(asset.asset_id),
        restore: () => restoreAsset(asset.asset_id),
      }
      const updatedAsset = await actions[action]()
      onAssetUpdated(updatedAsset)
      setStatusMessage(lifecycleCopy[action].success(updatedAsset))
    } catch (error) {
      setLifecycleError(
        error instanceof Error
          ? getErrorMessage(
              error,
              "Your account does not have permission to change this asset's lifecycle.",
            )
          : lifecycleCopy[action].fallbackError,
      )
    } finally {
      restoreLifecycleFocus.current = true
      setPendingLifecycle(null)
      setIsChangingStatus(false)
    }
  }

  const closeButton = (
    <button
      className="rounded-[5px] border border-[#dce3ed] bg-white px-[10px] py-[6px] text-[10px] text-[#59677a] focus-visible:outline-2 focus-visible:outline-[#347ee9] focus-visible:outline-offset-[3px]"
      type="button"
      onClick={handleAttemptClose}
      disabled={isSaving || isChangingStatus}
      aria-label="Close asset details"
    >
      ×
    </button>
  )

  return (
    <dialog
      ref={dialogRef}
      className="m-auto max-h-[calc(100dvh-48px)] w-[min(720px,calc(100vw-32px))] overflow-y-auto rounded-[10px] border-0 bg-white px-6 pb-[18px] pt-[22px] shadow-[0_24px_60px_rgb(15_27_45_/_28%)] backdrop:bg-[rgb(20_33_54_/_45%)]"
      id="asset-details"
      aria-labelledby="details-title"
      onClose={handleDialogClose}
      onCancel={(event) => {
        event.preventDefault()
        handleAttemptClose()
      }}
      onClick={closeOnBackdropClick}
    >
      {/* Header */}
      <header className="flex items-start justify-between gap-3 border-b border-[#e8edf3] pb-4">
        <div>
          <p className="mb-[6px] text-[9px] font-bold tracking-[1px] text-[#8491a4]">
            ASSET DETAILS · {asset.asset_identifier}
          </p>

          <h2
            className="m-0 text-[15px] font-[650] text-[#26344a]"
            id="details-title"
          >
            {asset.name}
          </h2>

          <div className="mt-2">
            <div className="flex flex-wrap items-center gap-2">
              {asset.is_deleted && <Badge tone="neutral">Archived</Badge>}
              <span
                className={`rounded-xl px-2 py-1 text-[9px] font-[650] ${statusClassNames[asset.status]}`}
              >
                {asset.status.replaceAll('_', ' ')}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          {!isEditing && canEdit && (
            <button
              className="rounded-[5px] border border-[#2672e8] bg-[#2672e8] px-[10px] py-[6px] text-[10px] text-white focus-visible:outline-2 focus-visible:outline-[#347ee9] focus-visible:outline-offset-[3px]"
              type="button"
              onClick={startEditing}
            >
              Edit information
            </button>
          )}

          {closeButton}
        </div>
      </header>

      {/* Editing form */}
      {isEditing && canEdit ? (
        <form
          className="pt-[15px]"
          onSubmit={handleSave}
          aria-busy={isSaving}
        >
          <div className="grid grid-cols-2 gap-x-6 gap-y-4">
            <label className="flex min-w-0 flex-col gap-[6px]">
              <span className="text-[10px] font-[650] text-[#8792a2]">
                Asset ID · Read only
              </span>
              <input
                className="w-full rounded-[5px] border border-[#dce3ed] bg-[#f1f3f6] px-3 py-2 text-[12px] text-[#68768a]"
                value={asset.asset_identifier}
                readOnly
              />
            </label>

            <label className="flex min-w-0 flex-col gap-[6px]">
              <span className="text-[10px] font-[650] text-[#8792a2]">
                Current Status · Read only
              </span>
              <input
                className="w-full rounded-[5px] border border-[#dce3ed] bg-[#f1f3f6] px-3 py-2 text-[12px] text-[#68768a]"
                value={asset.status.replaceAll('_', ' ')}
                readOnly
              />
            </label>

            <label className="flex min-w-0 flex-col gap-[6px]">
              <span className="text-[10px] font-[650] text-[#8792a2]">
                Asset Name *
              </span>
              <input
                className="w-full rounded-[5px] border border-[#dce3ed] bg-white px-3 py-2 text-[12px] text-[#39465a] focus:border-blue-500 focus:outline-none"
                required
                maxLength={255}
                value={draft.name}
                onChange={(event) => {
                  setDraft((current) => ({
                    ...current,
                    name: event.target.value,
                  }))
                  setValidationError('')
                }}
              />
            </label>

            <label className="flex min-w-0 flex-col gap-[6px]">
              <span className="text-[10px] font-[650] text-[#8792a2]">
                Category · Read only
              </span>
              <input
                className="w-full rounded-[5px] border border-[#dce3ed] bg-[#f1f3f6] px-3 py-2 text-[12px] text-[#68768a]"
                value={asset.equipment_type.category.name}
                readOnly
              />
            </label>

            <label className="flex min-w-0 flex-col gap-[6px]">
              <span className="text-[10px] font-[650] text-[#8792a2]">
                Equipment Type · Read only
              </span>
              <input
                className="w-full rounded-[5px] border border-[#dce3ed] bg-[#f1f3f6] px-3 py-2 text-[12px] text-[#68768a]"
                value={asset.equipment_type.name}
                readOnly
              />
            </label>

            <label className="flex min-w-0 flex-col gap-[6px]">
              <span className="text-[10px] font-[650] text-[#8792a2]">
                Acquisition Date
              </span>
              <input
                className="w-full rounded-[5px] border border-[#dce3ed] bg-white px-3 py-2 text-[12px] text-[#39465a] focus:border-blue-500 focus:outline-none"
                type="date"
                value={draft.acquisition_date ?? ''}
                onChange={(event) => {
                  setDraft((current) => ({
                    ...current,
                    acquisition_date: event.target.value || null,
                  }))
                }}
              />
            </label>

            <label className="flex min-w-0 flex-col gap-[6px]">
              <span className="text-[10px] font-[650] text-[#8792a2]">
                Serial Number
              </span>
              <input
                className="w-full rounded-[5px] border border-[#dce3ed] bg-white px-3 py-2 text-[12px] text-[#39465a] focus:border-blue-500 focus:outline-none"
                maxLength={100}
                placeholder="e.g. FLK-87V-12345"
                value={draft.serial_number}
                onChange={(event) => {
                  setDraft((current) => ({
                    ...current,
                    serial_number: event.target.value,
                  }))
                }}
              />
            </label>

            <label className="flex min-w-0 flex-col gap-[6px]">
              <span className="text-[10px] font-[650] text-[#8792a2]">
                Required Certifications
              </span>
              <input
                className="w-full rounded-[5px] border border-[#dce3ed] bg-[#f1f3f6] px-3 py-2 text-[12px] text-[#68768a]"
                value={
                  certifications?.map((certification) => certification.name).join(', ') ||
                  'None'
                }
                readOnly
              />
            </label>
          </div>

          {validationError && (
            <div className="mt-3 rounded-[5px] border border-red-200 bg-red-50 p-3">
              <p className="text-[10px] font-medium text-red-600" role="alert">
                {validationError}
              </p>
            </div>
          )}

          {errorMessage && (
            <div className="mt-3 rounded-[5px] border border-red-200 bg-red-50 p-3">
              <p className="text-[10px] font-medium text-red-600" role="alert">
                {errorMessage}
              </p>
            </div>
          )}

          <div className="mt-6 flex items-center justify-end gap-2 border-t border-[#e8edf3] pt-4">
            <button
              className="rounded-[5px] border border-[#dce3ed] bg-white px-[10px] py-[6px] text-[10px] text-[#59677a] disabled:cursor-wait disabled:opacity-70"
              type="button"
              disabled={isSaving || isChangingStatus}
              onClick={handleAttemptClose}
            >
              Cancel
            </button>

            <button
              className="rounded-[5px] border border-[#2672e8] bg-[#2672e8] px-[10px] py-[6px] text-[10px] text-white disabled:cursor-wait disabled:opacity-70"
              type="submit"
              disabled={isSaving || isChangingStatus || !isDirty}
            >
              {isSaving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      ) : (
        /* Read-only details */
        <dl className="mt-4 grid grid-cols-3 gap-x-[23px] gap-y-[17px] max-[700px]:grid-cols-2 max-[390px]:grid-cols-1">
          <div>
            <dt className="mb-[5px] text-[9px] font-[650] tracking-[0.25px] text-[#8792a2] uppercase">
              Asset ID
            </dt>
            <dd className="m-0 [overflow-wrap:anywhere] text-[11px] text-[#39465a]">
              {asset.asset_identifier}
            </dd>
          </div>

          <div>
            <dt className="mb-[5px] text-[9px] font-[650] tracking-[0.25px] text-[#8792a2] uppercase">
              Category
            </dt>
            <dd className="m-0 [overflow-wrap:anywhere] text-[11px] text-[#39465a]">
              {asset.equipment_type.category.name}
            </dd>
          </div>

          <div>
            <dt className="mb-[5px] text-[9px] font-[650] tracking-[0.25px] text-[#8792a2] uppercase">
              Equipment Type
            </dt>
            <dd className="m-0 [overflow-wrap:anywhere] text-[11px] text-[#39465a]">
              {asset.equipment_type.name}
            </dd>
          </div>

          <div>
            <dt className="mb-[5px] text-[9px] font-[650] tracking-[0.25px] text-[#8792a2] uppercase">
              Status
            </dt>
            <dd className="m-0 [overflow-wrap:anywhere] text-[11px] text-[#39465a]">
              {asset.status.replaceAll('_', ' ')}
            </dd>
          </div>

          <div>
            <dt className="mb-[5px] text-[9px] font-[650] tracking-[0.25px] text-[#8792a2] uppercase">
              Acquisition Date
            </dt>
            <dd className="m-0 [overflow-wrap:anywhere] text-[11px] text-[#39465a]">
              {asset.acquisition_date ?? 'Not recorded'}
            </dd>
          </div>

          <div>
            <dt className="mb-[5px] text-[9px] font-[650] tracking-[0.25px] text-[#8792a2] uppercase">
              Serial Number
            </dt>
            <dd className="m-0 [overflow-wrap:anywhere] text-[11px] text-[#39465a]">
              {asset.serial_number || 'Not recorded'}
            </dd>
          </div>

          <div>
            <dt className="mb-[5px] text-[9px] font-[650] tracking-[0.25px] text-[#8792a2] uppercase">
              Description
            </dt>
            <dd className="m-0 [overflow-wrap:anywhere] text-[11px] text-[#39465a]">
              {asset.equipment_type.description || 'No description recorded'}
            </dd>
          </div>

          {certifications !== undefined && (
            <div className="col-span-full">
              <dt className="mb-[5px] text-[9px] font-[650] tracking-[0.25px] text-[#8792a2] uppercase">
                Required Certifications
              </dt>
              <dd className="m-0 [overflow-wrap:anywhere] text-[11px] text-[#39465a]">
                {certifications.length === 0 ? (
                  'None required'
                ) : (
                  <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                    {certifications.map((certification) => (
                      <li
                        className="rounded-xl border border-[#d6e2f5] bg-[#f1f6ff] px-[9px] py-[3px] text-[10px] font-semibold text-[#174fa1]"
                        key={certification.certification_id}
                      >
                        {certification.name}
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
          )}
        </dl>
      )}

      {/* Read-only access message */}
      {!canEdit && (
        <p className="mt-3 text-[10px] text-[#68768a]">
          You have read-only access to this asset.
        </p>
      )}

      {/* Unsaved changes warning */}
      {showUnsavedWarning && (
        <section
          className="mt-4 rounded-[7px] border border-[#f0c978] bg-[#fff9eb] p-4"
          role="alertdialog"
          aria-labelledby="unsaved-warning-title"
          aria-describedby="unsaved-warning-description"
        >
          <h3
            id="unsaved-warning-title"
            className="mb-1 text-[12px] font-bold text-[#805500]"
          >
            Unsaved changes
          </h3>

          <p
            id="unsaved-warning-description"
            className="mb-3 text-[11px] text-[#805500]"
          >
            You have changes that haven't been saved. Do you want to discard them?
          </p>

          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={handleKeepEditing}
              className="rounded-[5px] border border-[#dce3ed] bg-white px-3 py-2 text-[10px] font-semibold text-[#59677a]"
            >
              Keep editing
            </button>

            <button
              type="button"
              onClick={handleDiscardChanges}
              className="rounded-[5px] bg-[#b42332] px-3 py-2 text-[10px] font-semibold text-white"
            >
              Discard changes
            </button>
          </div>
        </section>
      )}

      <section className="mt-6 border-t border-[#e8edf3] pt-4">
        <h3 className="mb-3 text-[12px] font-bold text-[#26344a]">
          Asset Lifecycle
        </h3>
        <div className="mb-4 rounded-[5px] border border-blue-100 bg-blue-50 p-4">
          <h4 className="mb-1 text-[11px] font-bold text-gray-800">
            Lifecycle Safeguards
          </h4>
          <p className="text-[10px] text-gray-600">
            {lifecycleGuidance}
          </p>
          {asset.is_deleted && !restoreBlocker && (
            <p className="mt-1 text-[10px] text-gray-600">
              Restore requires the equipment type and category to be active.
            </p>
          )}
        </div>

        {pendingLifecycle && (
          <section
            className="mb-4 rounded-[7px] border border-[#f0c978] bg-[#fff9eb] p-4"
            role="alertdialog"
            aria-labelledby="lifecycle-confirm-title"
            aria-describedby="lifecycle-confirm-description"
          >
            <h3
              id="lifecycle-confirm-title"
              className="mb-1 text-[12px] font-bold text-[#805500]"
            >
              {lifecycleCopy[pendingLifecycle].title}
            </h3>
            <p
              id="lifecycle-confirm-description"
              className="mb-3 text-[11px] text-[#805500]"
            >
              {lifecycleCopy[pendingLifecycle].body}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                ref={lifecycleCancelRef}
                onClick={cancelLifecycleChange}
                disabled={isChangingStatus}
                className="rounded-[5px] border border-[#dce3ed] bg-white px-3 py-2 text-[10px] font-semibold text-[#59677a] disabled:cursor-wait disabled:opacity-70"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmLifecycleChange}
                disabled={isChangingStatus}
                className="rounded-[5px] bg-[#b42332] px-3 py-2 text-[10px] font-semibold text-white disabled:cursor-wait disabled:opacity-70"
              >
                {isChangingStatus
                  ? 'Saving...'
                  : lifecycleCopy[pendingLifecycle].confirm}
              </button>
            </div>
          </section>
        )}

        {lifecycleError && (
          <div className="mb-4 rounded-[5px] border border-red-200 bg-red-50 p-3">
            <p className="text-[10px] font-medium text-red-600" role="alert">
              {lifecycleError}
            </p>
          </div>
        )}

        {canEdit && (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {asset.is_deleted ? (
              <button
                className="rounded-[5px] border border-[#dce3ed] bg-white px-4 py-2 text-[12px] font-semibold text-[#59677a] focus-visible:outline-2 focus-visible:outline-[#347ee9] focus-visible:outline-offset-[3px] disabled:cursor-wait disabled:opacity-70"
                type="button"
                ref={lifecycleTriggerRef}
                onClick={() => requestLifecycleChange('restore')}
                disabled={
                  isSaving ||
                  isChangingStatus ||
                  pendingLifecycle !== null ||
                  Boolean(restoreBlocker)
                }
                title={restoreBlocker || undefined}
              >
                Restore Asset
              </button>
            ) : (
              <>
                {asset.status === 'Retired' ? (
                  <button
                    className="rounded-[5px] border border-[#dce3ed] bg-white px-4 py-2 text-[12px] font-semibold text-[#59677a] focus-visible:outline-2 focus-visible:outline-[#347ee9] focus-visible:outline-offset-[3px] disabled:cursor-wait disabled:opacity-70"
                    type="button"
                    ref={lifecycleTriggerRef}
                    onClick={() => requestLifecycleChange('reactivate')}
                    disabled={isSaving || isChangingStatus || pendingLifecycle !== null}
                  >
                    Reactivate Asset
                  </button>
                ) : (
                  <button
                    className="rounded-[5px] border border-[#dce3ed] bg-white px-4 py-2 text-[12px] font-semibold text-[#59677a] focus-visible:outline-2 focus-visible:outline-[#347ee9] focus-visible:outline-offset-[3px] disabled:cursor-not-allowed disabled:opacity-50"
                    type="button"
                    ref={lifecycleTriggerRef}
                    onClick={() => requestLifecycleChange('retire')}
                    disabled={
                      isSaving ||
                      isChangingStatus ||
                      pendingLifecycle !== null ||
                      !canRetire
                    }
                  >
                    Retire Asset
                  </button>
                )}
                <button
                  className="rounded-[5px] border border-red-200 bg-white px-4 py-2 text-[12px] font-semibold text-red-600 focus-visible:outline-2 focus-visible:outline-[#347ee9] focus-visible:outline-offset-[3px] disabled:cursor-not-allowed disabled:opacity-50"
                  type="button"
                  onClick={() => requestLifecycleChange('archive')}
                  disabled={
                    isSaving ||
                    isChangingStatus ||
                    pendingLifecycle !== null ||
                    !canArchive
                  }
                >
                  Archive Asset
                </button>
              </>
            )}
          </div>
        )}

        {!asset.is_deleted && !canRetire && (
          <p className="-mt-2 mb-4 text-[10px] text-[#68768a]">
            Return the asset or complete its maintenance before retiring or archiving it.
          </p>
        )}
      </section>

      <section className="mt-6 border-t border-[#e8edf3] pt-4">
        <h3 className="mb-3 text-[12px] font-bold text-[#26344a]">
          Asset Operations
        </h3>
        <div className="grid grid-cols-2 gap-3">
          {canViewLending && (
            <button
              type="button"
              onClick={() =>
                requestNavigation(`/loans?asset_id=${asset.asset_id}`)
              }
              disabled={operationsBusy}
              className="flex items-center justify-between rounded-[5px] border border-[#dce3ed] bg-white px-3 py-2 text-[11px] font-[650] text-[#59677a] hover:bg-[#f8f9fb] focus-visible:outline-2 focus-visible:outline-[#347ee9] focus-visible:outline-offset-[3px] disabled:cursor-not-allowed disabled:opacity-50"
            >
              View Lending History <span>›</span>
            </button>
          )}

          {canViewMaintenance && (
            <button
              type="button"
              onClick={() =>
                requestNavigation(`/maintenance?asset_id=${asset.asset_id}`)
              }
              disabled={operationsBusy}
              className="flex items-center justify-between rounded-[5px] border border-[#dce3ed] bg-white px-3 py-2 text-[11px] font-[650] text-[#59677a] hover:bg-[#f8f9fb] focus-visible:outline-2 focus-visible:outline-[#347ee9] focus-visible:outline-offset-[3px] disabled:cursor-not-allowed disabled:opacity-50"
            >
              View Maintenance History <span>›</span>
            </button>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {canCheckout && (
            <button
              className="rounded-[5px] border border-[#dce3ed] bg-white px-4 py-2 text-[12px] font-semibold text-[#59677a] hover:bg-[#f8f9fb] focus-visible:outline-2 focus-visible:outline-[#347ee9] focus-visible:outline-offset-[3px] disabled:cursor-not-allowed disabled:opacity-50"
              type="button"
              onClick={() => {
                const params = new URLSearchParams({
                  asset_id: String(asset.asset_id),
                  checkout: '1',
                })
                requestNavigation(`/loans?${params}`)
              }}
              disabled={operationsBusy || Boolean(workflowBlocker)}
              title={workflowBlocker || undefined}
            >
              Check Out Asset
            </button>
          )}

          {canStartMaintenance && (
            <button
              className="rounded-[5px] border border-[#dce3ed] bg-white px-4 py-2 text-[12px] font-semibold text-[#59677a] hover:bg-[#f8f9fb] focus-visible:outline-2 focus-visible:outline-[#347ee9] focus-visible:outline-offset-[3px] disabled:cursor-not-allowed disabled:opacity-50"
              type="button"
              onClick={() => {
                const params = new URLSearchParams({
                  asset_id: String(asset.asset_id),
                  create: '1',
                })
                requestNavigation(`/maintenance?${params}`, {
                  preselectedAsset: {
                    asset_id: asset.asset_id,
                    asset_identifier: asset.asset_identifier,
                    name: asset.name,
                  },
                })
              }}
              disabled={operationsBusy || Boolean(workflowBlocker)}
              title={workflowBlocker || undefined}
            >
              Start Maintenance
            </button>
          )}
        </div>
        {(canCheckout || canStartMaintenance) && workflowBlocker && (
          <p className="mt-3 text-[10px] text-[#68768a]">
            {workflowBlocker}
          </p>
        )}
      </section>

      {statusMessage && (
        <p className="mt-3 text-[10px] text-[#087443]" role="status">
          {statusMessage}
        </p>
      )}
      {canViewMaintenance && <MaintenanceHistory assetId={asset.asset_id} />}
    </dialog>
  )
}
