import { getBorrowerDisplayName, type BorrowerRecord } from '../api'
import BorrowerStandingBadge from './BorrowerStandingBadge'

const headerClassName =
  'sticky top-0 z-[1] border-b border-line bg-page px-[17px] py-[11px] text-left text-[9px] font-bold uppercase tracking-[0.04em] text-muted'
const cellClassName = 'border-b border-divider px-[17px] py-[13px] text-[11px] text-muted'
const columnWidths = ['15%', '32%', '22%', '19%', '12%']
const interactiveTargetSelector =
  'a, button, input, select, textarea, summary, [contenteditable="true"], [role="button"], [role="link"], [role="checkbox"], [role="menuitem"], [tabindex]:not([tabindex="-1"])'

interface BorrowerTableProps {
  appliedSearch: string
  hasAppliedFilters?: boolean
  borrowers: BorrowerRecord[]
  errorMessage: string
  isLoading: boolean
  onViewDetails: (borrower: BorrowerRecord) => void
}

export default function BorrowerTable({
  appliedSearch,
  hasAppliedFilters = Boolean(appliedSearch),
  borrowers,
  errorMessage,
  isLoading,
  onViewDetails,
}: BorrowerTableProps) {
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <table className="w-full min-w-[860px] table-fixed border-collapse text-left">
        <colgroup>
          {columnWidths.map((width) => (
            <col key={width} style={{ width }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th className={headerClassName} scope="col">UNB ID</th>
            <th className={headerClassName} scope="col">Borrower Name</th>
            <th className={headerClassName} scope="col">Eligibility Status</th>
            <th className={headerClassName} scope="col">Standing</th>
            <th className={`${headerClassName} text-center`} scope="col">Active Loans</th>
          </tr>
        </thead>
        <tbody>
          {borrowers.map((borrower) => (
            <tr
              key={borrower.borrower_id}
              tabIndex={0}
              aria-label={`View details for ${getBorrowerDisplayName(borrower)}, UNB ID ${borrower.unb_id}`}
              onClick={(event) => {
                const target = event.target instanceof Element
                  ? event.target.closest(interactiveTargetSelector)
                  : null
                if (target && target !== event.currentTarget) return
                onViewDetails(borrower)
              }}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onViewDetails(borrower)
                }
              }}
              className="cursor-pointer hover:bg-page focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-[-2px]"
            >
              <td className={`${cellClassName} font-mono font-[650] text-body`}>
                {borrower.unb_id}
              </td>
              <td className={`${cellClassName} font-[650] text-body`}>
                <span
                  className="block truncate"
                  title={getBorrowerDisplayName(borrower)}
                >
                  {getBorrowerDisplayName(borrower)}
                </span>
              </td>
              <td className={cellClassName}>
                <BorrowerStandingBadge eligibilityStatus={borrower.eligibility_status} />
              </td>
              <td className={cellClassName}>
                <BorrowerStandingBadge standing={borrower.standing} />
              </td>
              <td className={`${cellClassName} text-center tabular-nums text-body`}>
                {borrower.active_loans_count}
              </td>
            </tr>
          ))}
          {!isLoading && borrowers.length === 0 && (
            <tr>
              <td
                className="h-[116px] px-[17px] text-center text-[11px] text-subtle whitespace-normal"
                colSpan={5}
              >
                {errorMessage
                  ? 'The borrower list could not be loaded.'
                  : hasAppliedFilters
                    ? 'No borrowers match the current search and filters.'
                    : 'No active borrowers are available.'}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
