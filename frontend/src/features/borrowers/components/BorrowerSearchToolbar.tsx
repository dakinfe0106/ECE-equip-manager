import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { BorrowerFilters } from '../types'

interface BorrowerSearchToolbarProps {
  isLoading: boolean
  onSearch: (event: FormEvent<HTMLFormElement>) => void
  onSearchChange: (value: string) => void
  onApplyFilters: (filters: BorrowerFilters) => void
  onResetFilters: () => void
  search: string
  filters: BorrowerFilters
  appliedFilters: BorrowerFilters
  onFiltersChange: (filters: BorrowerFilters) => void
}

export default function BorrowerSearchToolbar({
  isLoading,
  onSearch,
  onSearchChange,
  onApplyFilters,
  onResetFilters,
  search,
  filters,
  appliedFilters,
  onFiltersChange,
}: BorrowerSearchToolbarProps) {
  const [isOpen, setIsOpen] = useState(false)
  const filterButtonRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const activeFilterCount = Object.values(appliedFilters).filter(Boolean).length
  const selectClass =
    'min-h-9 w-full rounded-lg border border-input bg-white px-3 text-[12px] text-body outline-none focus:border-primary focus:ring-2 focus:ring-primary/15'
  const labelClass = 'mb-1.5 block text-[11px] font-semibold text-body'

  const closePopover = useCallback((restoreFocus = false) => {
    onFiltersChange(appliedFilters)
    setIsOpen(false)
    if (restoreFocus) filterButtonRef.current?.focus()
  }, [appliedFilters, onFiltersChange])

  useEffect(() => {
    if (!isOpen) return

    const firstEnabledSelect =
      popoverRef.current?.querySelector<HTMLSelectElement>('select:not(:disabled)')
    const focusTarget =
      firstEnabledSelect
      ?? popoverRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')
    focusTarget?.focus()

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (popoverRef.current?.contains(target) || filterButtonRef.current?.contains(target)) return
      closePopover()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closePopover(true)
      }
    }

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, closePopover])

  const openPopover = () => {
    onFiltersChange(appliedFilters)
    setIsOpen(true)
  }

  const applyFilters = () => {
    onApplyFilters(filters)
    setIsOpen(false)
    filterButtonRef.current?.focus()
  }

  const resetFilters = () => {
    onResetFilters()
    setIsOpen(false)
    filterButtonRef.current?.focus()
  }

  return (
    <div
      className="relative z-20 border-b border-divider px-[17px] py-[10px]"
    >
      <form
        role="search"
        onSubmit={onSearch}
        noValidate
        className="flex items-center gap-2 max-[520px]:flex-col max-[520px]:items-stretch"
      >
        <label htmlFor="borrower-search" className="sr-only">
          Search borrowers
        </label>
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-page px-[11px] text-subtle focus-within:border-primary">
          <svg
            className="h-4 w-4 shrink-0 fill-none stroke-current stroke-[1.8]"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-4-4" />
          </svg>
          <input
            id="borrower-search"
            name="search"
            type="search"
            className="w-full border-0 bg-transparent py-[9px] text-[12px] text-body outline-none"
            value={search}
            placeholder="Search name, username, or UNB ID..."
            disabled={isLoading}
            onChange={(event) => onSearchChange(event.target.value)}
          />
        </div>

        <button
          type="submit"
          disabled={isLoading}
          className="min-h-9 rounded-lg bg-primary px-4 text-[11px] font-semibold text-white hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2 disabled:opacity-50 max-[520px]:w-full"
        >
          Search
        </button>

        <div className="relative max-[520px]:self-end">
          <button
            ref={filterButtonRef}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={isOpen}
            aria-controls="borrower-filter-popover"
            onClick={() => (isOpen ? closePopover() : openPopover())}
            className="flex min-h-9 items-center gap-[7px] rounded-lg border border-input bg-white px-[10px] text-[11px] font-[650] text-body hover:bg-page focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2"
          >
            <svg
              className="h-[15px] w-[15px] fill-none stroke-current stroke-[1.8] [stroke-linecap:round] [stroke-linejoin:round]"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="M4 5h16l-6 7v5l-4 2v-7z" />
            </svg>
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </button>

          {isOpen && (
            <div
              ref={popoverRef}
              id="borrower-filter-popover"
              role="dialog"
              aria-labelledby="borrower-filter-title"
              className="absolute right-0 top-full z-50 mt-2 w-[320px] max-w-[calc(100vw-32px)] rounded-lg border border-line bg-white p-4 shadow-lg"
            >
              <div className="mb-3 flex items-center justify-between">
                <h2
                  id="borrower-filter-title"
                  className="m-0 text-[13px] font-semibold text-body"
                >
                  Filter borrowers
                </h2>
                <button
                  type="button"
                  onClick={() => closePopover(true)}
                  aria-label="Close filters"
                  className="rounded px-2 py-1 text-[16px] leading-none text-subtle hover:bg-page hover:text-body focus-visible:outline-2 focus-visible:outline-primary"
                >
                  ×
                </button>
              </div>

              <div className="space-y-3">
                <label htmlFor="borrower-eligibility" className="block">
                  <span className={labelClass}>Eligibility Status</span>
                  <select
                    id="borrower-eligibility"
                    className={selectClass}
                    value={filters.eligibility_status}
                    disabled={isLoading}
                    onChange={(event) =>
                      onFiltersChange({
                        ...filters,
                        eligibility_status:
                          event.target.value as BorrowerFilters['eligibility_status'],
                      })
                    }
                  >
                    <option value="">All statuses</option>
                    <option value="eligible">Eligible</option>
                    <option value="ineligible">Ineligible</option>
                    <option value="unavailable">Unavailable</option>
                  </select>
                </label>

                <label htmlFor="borrower-standing" className="block">
                  <span className={labelClass}>Standing</span>
                  <select
                    id="borrower-standing"
                    className={selectClass}
                    value={filters.standing}
                    disabled={isLoading}
                    onChange={(event) =>
                      onFiltersChange({
                        ...filters,
                        standing:
                          event.target.value as BorrowerFilters['standing'],
                      })
                    }
                  >
                    <option value="">All standings</option>
                    <option value="good_standing">Good Standing</option>
                    <option value="first_warning">First Warning</option>
                    <option value="final_warning">Final Warning</option>
                    <option value="restricted">Restricted</option>
                    <option value="overdue">Overdue</option>
                  </select>
                </label>

                <label htmlFor="borrower-active-loans" className="block">
                  <span className={labelClass}>Active Loans</span>
                  <select
                    id="borrower-active-loans"
                    className={selectClass}
                    value={filters.active_loans}
                    disabled={isLoading}
                    onChange={(event) =>
                      onFiltersChange({
                        ...filters,
                        active_loans:
                          event.target.value as BorrowerFilters['active_loans'],
                      })
                    }
                  >
                    <option value="">All borrowers</option>
                    <option value="has_loans">Has active loans</option>
                    <option value="no_loans">No active loans</option>
                  </select>
                </label>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-divider pt-3">
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={resetFilters}
                  className="rounded-md px-2 py-2 text-[11px] font-medium text-primary hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
                >
                  Reset
                </button>
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={applyFilters}
                  className="rounded-md bg-primary px-3 py-2 text-[11px] font-semibold text-white hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2 disabled:opacity-50"
                >
                  Apply Filters
                </button>
              </div>
            </div>
          )}
        </div>
      </form>
    </div>
  )
}
