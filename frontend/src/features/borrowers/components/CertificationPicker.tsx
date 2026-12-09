import type { ReactNode } from 'react'
import type { CertificationOption } from '../../assets/api'

interface CertificationPickerProps {
  labelId: string
  options?: CertificationOption[]
  error?: string
  selectedIds: number[]
  onToggle: (id: number) => void
  onRetry?: () => void
  disabled?: boolean
  // Shown while the catalog is loading or failed to load.
  fallback?: ReactNode
}

export default function CertificationPicker({
  labelId,
  options,
  error,
  selectedIds,
  onToggle,
  onRetry,
  disabled = false,
  fallback,
}: CertificationPickerProps) {
  if (options === undefined) {
    return (
      <div className="space-y-2">
        {error ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger/20 bg-danger-soft px-3 py-2">
            <p role="alert" className="m-0 text-[11px] text-danger">
              Unable to load certifications. {error}
            </p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="rounded-md border border-danger/20 bg-white px-3 py-1.5 text-[11px] font-semibold text-danger focus-visible:outline-2 focus-visible:outline-danger focus-visible:outline-offset-2"
              >
                Retry
              </button>
            )}
          </div>
        ) : onRetry ? (
          <p role="status" className="m-0 text-[11px] text-muted">
            Loading certifications…
          </p>
        ) : null}
        {fallback}
      </div>
    )
  }

  if (options.length === 0) {
    return (
      <p className="m-0 rounded-lg border border-input bg-page px-[11px] py-[10px] text-[11px] text-muted">
        No certifications have been created yet.
      </p>
    )
  }

  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-wrap gap-[7px]">
      {options.map((option) => {
        const selected = selectedIds.includes(option.certification_id)
        return (
          <button
            key={option.certification_id}
            type="button"
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onToggle(option.certification_id)}
            className={`rounded-full border px-3 py-[6px] text-[11px] font-[650] focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2 disabled:opacity-60 ${
              selected
                ? 'border-primary/40 bg-primary-soft text-primary'
                : 'border-input bg-white text-body hover:border-primary/40'
            }`}
          >
            {option.name}
          </button>
        )
      })}
    </div>
  )
}
