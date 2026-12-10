import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { DashboardSummary } from '../api'

interface DashboardSummaryCardsProps {
  summary: DashboardSummary | null
  canViewMaintenance?: boolean
  overdueCount?: number | 'Loading…' | 'Unavailable'
}

const cards = [
  { key: 'total_assets', label: 'Total Assets', path: '/assets?exclude_retired=true', tone: 'bg-primary-soft text-primary', icon: 'M7 3h10v18H7z M10 7h4 M10 11h4' },
  { key: 'available_assets', label: 'Available Assets', path: '/assets', status: 'Available', tone: 'bg-success-soft text-success', icon: 'M7 3h10v18H7z M10 7h4 M10 11h4' },
  { key: 'on_loan_assets', label: 'Assets On Loan', path: '/loans', status: 'on_loan', tone: 'bg-violet-soft text-violet', icon: 'M3 8h18l-4-5H7z M5 12v9 M19 12v9 M2 21h20' },
  { key: 'under_maintenance_assets', label: 'Under Maintenance', path: '/maintenance', status: 'in_progress', tone: 'bg-warning-soft text-warning', icon: 'm14.5 6.5-2 2 3 3 2-2a4 4 0 0 1-5 5L7 20l-3-3 5.5-5.5a4 4 0 0 1 5-5Z' },
] as const

const cardSurface = 'flex flex-1 min-h-[115px] min-w-0 items-start gap-[13px] rounded-[11px] border border-line bg-white p-[18px] shadow-[0_1px_2px_rgb(16_24_40_/_2.5%)]'
const cardInteraction = 'group cursor-pointer hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

function SummaryCard({ label, to, children }: { label: string; to?: string; children: ReactNode }) {
  return (
    <article aria-label={label} className="flex min-w-0 flex-col">
      {to ? (
        <Link to={to} className={`${cardSurface} ${cardInteraction}`}>{children}</Link>
      ) : (
        <div className={cardSurface}>{children}</div>
      )}
    </article>
  )
}

export default function DashboardSummaryCards({ summary, canViewMaintenance = false, overdueCount }: DashboardSummaryCardsProps) {
  const showLendingPreview = overdueCount !== undefined

  return (
    <section aria-label="Equipment summary" className={`grid gap-[15px] ${showLendingPreview ? 'grid-cols-5 max-[1250px]:grid-cols-3' : 'grid-cols-4'} max-[1050px]:grid-cols-2 max-[620px]:grid-cols-1`}>
      {cards.map((card) => {
        const canNavigate = card.path.startsWith('/assets')
          || (card.path === '/loans' && showLendingPreview)
          || (card.path === '/maintenance' && canViewMaintenance)
        const destination = 'status' in card ? `${card.path}?status=${card.status}` : card.path

        return (
          <SummaryCard key={card.key} label={card.label} to={canNavigate ? destination : undefined}>
            <div className={`grid size-[38px] shrink-0 place-items-center rounded-[10px] ${card.tone}`}>
              <svg className="size-5" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={card.icon} /></svg>
            </div>
            <div className="flex min-w-0 flex-1 flex-col">
              <p className="min-h-[30px] text-[11px] leading-[15px] font-semibold text-muted">{card.label}</p>
              <strong className="mt-0.5 text-[24px] leading-[1.05] font-bold text-heading">{summary ? summary[card.key] : '—'}</strong>
              {canNavigate && (
                <span className="mt-auto pt-2 text-[10px] text-subtle group-hover:text-primary group-focus-visible:text-primary">View detailed records <span aria-hidden="true">→</span></span>
              )}
            </div>
          </SummaryCard>
        )
      })}
      {showLendingPreview && (
        <SummaryCard label="Overdue Loans" to="/loans?status=overdue">
          <div className="grid size-[38px] shrink-0 place-items-center rounded-[10px] bg-danger-soft text-danger">
            <svg className="size-5" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8h18l-4-5H7z M5 12v9 M19 12v9 M2 21h20" /></svg>
          </div>
          <div className="min-w-0 flex-1">
            <p className="min-h-[30px] text-[11px] leading-[15px] font-semibold text-muted">Overdue Loans</p>
            <strong className={`mt-0.5 block ${typeof overdueCount === 'number' ? 'text-[24px]' : 'text-xs'} leading-[1.05] font-bold text-heading`}>{overdueCount}</strong>
            <span className="mt-2 block text-[10px] text-subtle group-hover:text-primary group-focus-visible:text-primary">View detailed records <span aria-hidden="true">→</span></span>
          </div>
        </SummaryCard>
      )}
    </section>
  )
}
