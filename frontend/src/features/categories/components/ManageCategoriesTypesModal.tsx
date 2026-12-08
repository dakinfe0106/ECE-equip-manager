import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import {
  archiveCategory,
  archiveEquipmentType,
  CategoryRequestError,
  describeCategoryError,
  fetchCategories,
  restoreCategory,
  restoreEquipmentType,
  type Category,
  type EquipmentType,
} from '../api'
import { useApiData } from '../hooks/useApiData'
import CategoryTable from './CategoryTable'
import CategoryToolbar from './CategoryToolbar'
import CategoryTypesDialog from './CategoryTypesDialog'

const focusableSelector = 'button:not([disabled]), [href], input, select, textarea'

type PendingLifecycleAction =
  | { kind: 'category'; action: 'archive' | 'restore'; id: number; name: string }
  | { kind: 'type'; action: 'archive' | 'restore'; id: number; name: string }

interface ManageCategoriesTypesModalProps {
  onClose: () => void
  onDataChanged: () => void
}

function lifecycleCopy(action: PendingLifecycleAction) {
  if (action.kind === 'category' && action.action === 'archive') {
    return {
      title: `Archive ${action.name}?`,
      body: 'It will be removed from category selection. Its ID and name remain reserved, and archived equipment types stay archived.',
      confirm: 'Confirm archive',
    }
  }
  if (action.kind === 'category') {
    return {
      title: `Restore ${action.name}?`,
      body: 'The existing category will become available for selection. Archived equipment types will remain archived.',
      confirm: 'Confirm restore',
    }
  }
  if (action.action === 'archive') {
    return {
      title: `Archive ${action.name}?`,
      body: 'It will be removed from equipment type selection. Its category relationship and certification requirements will be preserved.',
      confirm: 'Confirm archive',
    }
  }
  return {
    title: `Restore ${action.name}?`,
    body: 'The existing equipment type will become available for selection in its active category. Its certifications and assets will remain attached.',
    confirm: 'Confirm restore',
  }
}

function describeLifecycleError(error: unknown): string {
  if (error instanceof CategoryRequestError && error.status === 403) {
    return 'Your account does not have permission to manage categories and equipment types.'
  }
  if (error instanceof CategoryRequestError && error.status === 404) {
    return "This record could not be found. Refresh the list and try again."
  }
  return error instanceof Error
    ? error.message
    : 'The lifecycle change could not be completed. Please try again.'
}

export default function ManageCategoriesTypesModal({
  onClose,
  onDataChanged,
}: ManageCategoriesTypesModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const confirmationRef = useRef<HTMLElement>(null)
  const confirmationCancelRef = useRef<HTMLButtonElement>(null)
  const confirmationTriggerRef = useRef<HTMLElement | null>(null)
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  )
  const [includeArchived, setIncludeArchived] = useState(false)
  const [searchText, setSearchText] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<Category | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [pendingAction, setPendingAction] = useState<PendingLifecycleAction | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [successMessage, setSuccessMessage] = useState('')

  const load = useCallback(
    (signal: AbortSignal) =>
      fetchCategories(
        {
          deleted: includeArchived ? 'all' : 'false',
          search: appliedSearch,
        },
        signal,
      ),
    [includeArchived, appliedSearch],
  )
  const { loading, data: categories, error } = useApiData(load, refreshKey)

  useEffect(() => {
    dialogRef.current?.focus()
    return () => opener?.focus()
  }, [opener])

  useEffect(() => {
    if (pendingAction) {
      confirmationTriggerRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
      confirmationCancelRef.current?.focus()
    } else {
      confirmationTriggerRef.current?.focus()
    }
  }, [pendingAction])

  const requestCategoryAction = (
    action: 'archive' | 'restore',
    category: Category,
  ) => {
    setErrorMessage('')
    setSuccessMessage('')
    setPendingAction({
      kind: 'category',
      action,
      id: category.category_id,
      name: category.name,
    })
  }

  const requestTypeAction = (
    action: 'archive' | 'restore',
    equipmentType: EquipmentType,
  ) => {
    setErrorMessage('')
    setSuccessMessage('')
    setPendingAction({
      kind: 'type',
      action,
      id: equipmentType.type_id,
      name: equipmentType.name,
    })
  }

  const confirmAction = async () => {
    if (!pendingAction) return
    setIsSaving(true)
    setErrorMessage('')

    try {
      if (pendingAction.kind === 'category') {
        if (pendingAction.action === 'archive') {
          await archiveCategory(pendingAction.id)
        } else {
          await restoreCategory(pendingAction.id)
        }
      } else if (pendingAction.action === 'archive') {
        await archiveEquipmentType(pendingAction.id)
      } else {
        await restoreEquipmentType(pendingAction.id)
      }

      setSuccessMessage(
        `${pendingAction.name} was ${pendingAction.action === 'archive' ? 'archived' : 'restored'}.`,
      )
      setRefreshKey((current) => current + 1)
      onDataChanged()
    } catch (actionError: unknown) {
      setErrorMessage(describeLifecycleError(actionError))
    } finally {
      setPendingAction(null)
      setIsSaving(false)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (isSaving) return
      if (pendingAction) setPendingAction(null)
      else if (selectedCategory) setSelectedCategory(null)
      else onClose()
      return
    }
    if (event.key !== 'Tab' || !dialogRef.current) return
    const items = dialogRef.current.querySelectorAll<HTMLElement>(focusableSelector)
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const handleConfirmationKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (!isSaving) setPendingAction(null)
      return
    }
    if (event.key !== 'Tab' || !confirmationRef.current) return
    const items = confirmationRef.current.querySelectorAll<HTMLElement>(
      focusableSelector,
    )
    if (items.length === 0) return
    event.stopPropagation()
    const first = items[0]
    const last = items[items.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const searchCategories = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setAppliedSearch(searchText.trim())
  }
  const selectedCategoryDetails =
    selectedCategory === null
      ? null
      : categories?.find(
          (category) => category.category_id === selectedCategory.category_id,
        ) ?? selectedCategory

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-heading/55 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isSaving) onClose()
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="manage-taxonomy-title"
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className="flex max-h-[min(760px,calc(100vh-32px))] w-full max-w-[1050px] flex-col overflow-hidden rounded-[13px] border border-line bg-white shadow-[0_24px_70px_rgb(10_20_35_/_25%)] outline-none"
      >
        <header className="flex items-start justify-between gap-4 border-b border-divider px-5 py-4">
          <div>
            <h2 id="manage-taxonomy-title" className="m-0 text-[17px] font-bold text-heading">
              Manage Categories &amp; Types
            </h2>
            <p className="mb-0 mt-1 text-[11px] text-muted">
              Archive and restore taxonomy records without deleting their history.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close category and equipment type management"
            disabled={isSaving}
            className="rounded px-2 py-1 text-muted hover:bg-page focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <CategoryToolbar
          includeArchived={includeArchived}
          searchText={searchText}
          isLoading={loading}
          onIncludeArchivedChange={setIncludeArchived}
          onSearchTextChange={setSearchText}
          onSearch={searchCategories}
          onClear={() => {
            setSearchText('')
            setAppliedSearch('')
          }}
        />

        {successMessage && (
          <p className="mx-5 mb-3 rounded-md border border-success/20 bg-success-soft px-3 py-2 text-[11px] text-success" role="status">
            {successMessage}
          </p>
        )}
        {errorMessage && (
          <p className="mx-5 mb-3 rounded-md border border-danger/20 bg-danger-soft px-3 py-2 text-[11px] text-danger" role="alert">
            {errorMessage}
          </p>
        )}
        {loading && (
          <p className="mx-5 mb-3 rounded-md border border-primary/20 bg-primary-soft px-3 py-2 text-[11px] text-primary" role="status">
            Loading categories…
          </p>
        )}
        {error !== undefined && (
          <div className="mx-5 mb-3 flex items-center justify-between gap-3 rounded-md border border-danger/20 bg-danger-soft px-3 py-2 text-[11px] text-danger" role="alert">
            <span>{describeCategoryError(error, 'categories')}</span>
            <button
              type="button"
              onClick={() => setRefreshKey((current) => current + 1)}
              className="shrink-0 font-semibold underline"
            >
              Retry
            </button>
          </div>
        )}

        <CategoryTable
          categories={categories ?? []}
          canManage
          emptyMessage={
            appliedSearch
              ? `No categories match "${appliedSearch}".`
              : includeArchived
                ? 'There are no categories to show.'
                : 'There are no active categories.'
          }
          errorMessage={error === undefined ? '' : 'failed'}
          isLoading={loading}
          onSelectCategory={setSelectedCategory}
          onArchive={(category) => requestCategoryAction('archive', category)}
          onRestore={(category) => requestCategoryAction('restore', category)}
        />

        <footer className="flex justify-end border-t border-divider px-5 py-3">
          <button
            type="button"
            disabled={isSaving}
            className="min-h-9 rounded-md border border-input bg-white px-4 text-[11px] font-semibold text-body hover:bg-page focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
            onClick={onClose}
          >
            Close
          </button>
        </footer>

        {selectedCategoryDetails && (
          <CategoryTypesDialog
            key={selectedCategoryDetails.category_id}
            category={selectedCategoryDetails}
            includeArchived={includeArchived}
            canManage
            refreshKey={refreshKey}
            onClose={() => setSelectedCategory(null)}
            onArchive={(equipmentType) => requestTypeAction('archive', equipmentType)}
            onRestore={(equipmentType) => requestTypeAction('restore', equipmentType)}
          />
        )}

        {pendingAction && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center bg-heading/45 p-4">
            <section
              ref={confirmationRef}
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="taxonomy-confirm-title"
              aria-describedby="taxonomy-confirm-description"
              onKeyDown={handleConfirmationKeyDown}
              className="w-full max-w-[440px] rounded-xl border border-line bg-white p-5 shadow-[0_20px_60px_rgb(10_20_35_/_28%)]"
            >
              <h3 id="taxonomy-confirm-title" className="m-0 text-[14px] font-bold text-heading">
                {lifecycleCopy(pendingAction).title}
              </h3>
              <p id="taxonomy-confirm-description" className="mb-5 mt-2 text-[11px] leading-5 text-body">
                {lifecycleCopy(pendingAction).body}
              </p>
              {errorMessage && <p className="mb-4 text-[11px] text-danger" role="alert">{errorMessage}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={isSaving}
                  ref={confirmationCancelRef}
                  className="min-h-9 rounded-md border border-input px-3 text-[11px] font-semibold text-body hover:bg-page disabled:opacity-60"
                  onClick={() => setPendingAction(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  className={`min-h-9 rounded-md px-3 text-[11px] font-semibold text-white disabled:opacity-60 ${
                    pendingAction.action === 'archive'
                      ? 'bg-danger hover:opacity-90'
                      : 'bg-primary hover:bg-primary-hover'
                  }`}
                  onClick={() => void confirmAction()}
                >
                  {isSaving ? 'Saving…' : lifecycleCopy(pendingAction).confirm}
                </button>
              </div>
            </section>
          </div>
        )}
      </section>
    </div>
  )
}
