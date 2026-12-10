import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  describeCategoryError,
  fetchCategoryEquipmentTypes,
  type Category,
  type EquipmentType,
} from '../api'
import { useApiData } from '../hooks/useApiData'
import EquipmentTypeTable from './EquipmentTypeTable'
import StatusBadge from './StatusBadge'

const focusableSelector = 'button:not([disabled]), [href], input, select, textarea'

interface CategoryTypesDialogProps {
  category: Category
  includeArchived: boolean
  canManage: boolean
  refreshKey: number
  onClose: () => void
  onArchive: (equipmentType: EquipmentType) => void
  onRestore: (equipmentType: EquipmentType) => void
}

export default function CategoryTypesDialog({
  category,
  includeArchived,
  canManage,
  refreshKey,
  onClose,
  onArchive,
  onRestore,
}: CategoryTypesDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const [searchText, setSearchText] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')

  const load = useCallback(
    (signal: AbortSignal) =>
      fetchCategoryEquipmentTypes(
        String(category.category_id),
        signal,
        {
          deleted: includeArchived ? 'all' : 'false',
          search: appliedSearch,
        },
      ),
    [category.category_id, includeArchived, appliedSearch],
  )
  const { loading, data: equipmentTypes, error } = useApiData(load, refreshKey)

  useEffect(() => {
    const opener = document.activeElement
    dialogRef.current?.focus()
    return () => {
      if (opener instanceof HTMLElement) opener.focus()
    }
  }, [])

  useEffect(() => {
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  const keepFocusInside = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || !dialogRef.current) return
    const items = dialogRef.current.querySelectorAll<HTMLElement>(focusableSelector)
    if (items.length === 0) return

    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement
    if (event.shiftKey && (active === first || active === dialogRef.current)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && active === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-heading/55 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="category-types-title"
        tabIndex={-1}
        onKeyDown={keepFocusInside}
        className="flex max-h-[min(620px,calc(100vh-32px))] w-full max-w-[760px] flex-col overflow-hidden rounded-[13px] border border-line bg-white shadow-[0_24px_70px_rgb(10_20_35_/_25%)] outline-none"
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2
                className="m-0 text-[16px] font-bold text-heading"
                id="category-types-title"
              >
                {category.name}
              </h2>
              <StatusBadge isDeleted={category.is_deleted} />
            </div>
            <p className="m-0 mt-1 text-[11px] text-muted">
              Equipment types and their active asset counts.
            </p>
            {category.is_deleted && (
              <p className="mb-0 mt-2 text-[10px] text-warning">
                Restore this category before restoring any archived equipment types.
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="Close equipment types"
            className="rounded px-2 py-1 text-muted hover:bg-page focus-visible:outline-2 focus-visible:outline-primary"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-y border-divider px-5 py-3">
          <label className="sr-only" htmlFor="equipment-type-search">
            Search equipment types
          </label>
          <input
            id="equipment-type-search"
            type="search"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') setAppliedSearch(searchText.trim())
            }}
            placeholder="Search equipment types..."
            className="min-h-9 w-full max-w-[280px] rounded-md border border-input px-3 text-[11px] text-body outline-none focus:border-primary"
          />
          <button
            type="button"
            onClick={() => setAppliedSearch(searchText.trim())}
            disabled={loading}
            className="min-h-9 rounded-md bg-primary px-3 text-[11px] font-semibold text-white hover:bg-primary-hover disabled:opacity-60"
          >
            Search
          </button>
        </div>

        {loading && (
          <p className="mx-5 mt-3 rounded-md border border-primary/20 bg-primary-soft px-3 py-2 text-[11px] text-primary" role="status">
            Loading equipment types…
          </p>
        )}
        {error !== undefined && (
          <p className="mx-5 mt-3 rounded-md border border-danger/20 bg-danger-soft px-3 py-2 text-[11px] text-danger" role="alert">
            {describeCategoryError(error, 'equipment types')}
          </p>
        )}
        {equipmentTypes && (
          <EquipmentTypeTable
            equipmentTypes={equipmentTypes}
            canManage={canManage}
            categoryIsArchived={category.is_deleted}
            onArchive={onArchive}
            onRestore={onRestore}
          />
        )}

        <div className="flex justify-end border-t border-divider px-5 py-3">
          <button
            type="button"
            className="min-h-9 rounded-md border border-input bg-white px-4 text-[11px] font-semibold text-body hover:bg-page focus-visible:outline-2 focus-visible:outline-primary"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
