import type { DamageFlag } from '../types'

interface DamageFlagListProps {
  flags: DamageFlag[]
  selectedFlagId?: string
  onSelectFlag?: (flagId: string) => void
}

function formatDate(dateValue: string): string {
  if (!dateValue) return 'Unknown date'

  const date = new Date(`${dateValue}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return dateValue

  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date)
}

function formatTimestamp(timestamp?: string | null): string {
  if (!timestamp) return 'Not recorded'

  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return timestamp

  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

export default function DamageFlagList({
  flags,
  selectedFlagId,
  onSelectFlag,
}: DamageFlagListProps) {
  const unresolvedFlags = flags.filter((flag) => flag.status === 'unresolved')
  const resolvedFlags = flags.filter((flag) => flag.status === 'resolved')

  const renderFlag = (flag: DamageFlag, isResolved = false) => {
    const isSelected = selectedFlagId === flag.id

    return (
      <div
        key={flag.id}
        className={`rounded-[8px] border p-2 ${isSelected ? 'border-primary bg-primary-soft' : 'border-line bg-white'}`}
      >
        <div className="flex items-start gap-2">
          <button
            type="button"
            onClick={() => {
              onSelectFlag?.(flag.id)
            }}
            className="flex-1 text-left"
            aria-pressed={isSelected}
            aria-label={`Select ${isResolved ? 'resolved' : 'unresolved'} incident: ${flag.equipment_name ?? 'Unknown equipment'}, ${flag.reason}`}
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-[9px] font-semibold uppercase tracking-[0.25px] text-muted">
                {flag.equipment_name ?? 'Unknown equipment'}
              </span>
              <span className="rounded-full bg-neutral-soft px-2 py-0.5 text-[8px] font-semibold text-neutral">
                {isResolved ? 'Resolved' : 'Open'}
              </span>
            </div>
            <p className="mb-0 mt-1 text-[10px] leading-[1.4] text-body">{flag.reason}</p>
            <p className="mb-0 mt-1 text-[9px] text-muted">
              {formatDate(flag.incident_date)} • {flag.reviewed ? 'Reviewed' : 'Pending review'}
            </p>
          </button>
        </div>

        {flag.notes && <p className="mb-0 mt-1.5 text-[9px] leading-[1.4] text-muted">Note: {flag.notes}</p>}
        {isResolved && (
          <dl className="mt-1.5 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-2 gap-y-1 text-[9px] leading-[1.4]">
            <dt className="font-semibold text-muted">Resolved By</dt>
            <dd className="m-0 break-words text-body">
              {flag.resolved_by_display_name?.trim() || flag.resolved_by || 'Not recorded'}
            </dd>
            <dt className="font-semibold text-muted">Resolved On</dt>
            <dd className="m-0 text-body">
              {formatTimestamp(flag.resolved_at)}
            </dd>
            <dt className="font-semibold text-muted">Resolution Reason</dt>
            <dd className="m-0 break-words text-body">
              {flag.resolution_reason?.trim() || 'Not recorded'}
            </dd>
          </dl>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <section>
        <h3 className="mb-1.5 text-[9px] font-[650] uppercase tracking-[0.25px] text-muted">
          Unresolved negligent damage
        </h3>
        <div className="space-y-1.5">
          {unresolvedFlags.length === 0 ? (
            <p className="rounded-[8px] border border-dashed border-line bg-page p-2 text-[9px] text-muted">
              No unresolved damage flags.
            </p>
          ) : (
            unresolvedFlags.map((flag) => renderFlag(flag, false))
          )}
        </div>
      </section>

      <section>
        <h3 className="mb-1.5 text-[9px] font-[650] uppercase tracking-[0.25px] text-muted">
          Incident history
        </h3>
        <div className="space-y-1.5">
          {resolvedFlags.length === 0 ? (
            <p className="rounded-[8px] border border-dashed border-line bg-page p-2 text-[9px] text-muted">
              No resolved flags yet.
            </p>
          ) : (
            resolvedFlags.map((flag) => renderFlag(flag, true))
          )}
        </div>
      </section>
    </div>
  )
}
