import type { ImportSummary } from '../api'

function SummaryList({ title, items, note }: { title: string; items: string[]; note?: string }) {
  if (items.length === 0) return null
  return (
    <div className="mt-4">
      <h4 className="m-0 text-[11px] font-semibold text-body">{title}</h4>
      {note && <p className="mt-1 mb-0 text-[11px] text-subtle">{note}</p>}
      <ul aria-label={title} className="mt-2 mb-0 max-h-48 list-none overflow-y-auto rounded-lg border border-line bg-page p-0">
        {items.map((item, index) => (
          <li key={`${index}-${item}`} className="border-b border-line px-3 py-[7px] text-[11px] text-body last:border-b-0">{item}</li>
        ))}
      </ul>
    </div>
  )
}

export default function ImportSummaryView({ summary, done }: { summary: ImportSummary; done: boolean }) {
  const headingId = done ? 'import-result-title' : 'import-preview-title'
  const { totals } = summary
  const counts = [
    [done ? 'Added' : 'To add', totals.added],
    ['Already in inventory', totals.skipped],
    ['Rejected', totals.rejected],
  ] as const
  const shownRejected = summary.rejected.length
  return (
    <section aria-labelledby={headingId} className="mt-5 rounded-[9px] border border-line p-4">
      <h3 id={headingId} className="m-0 text-[13px] font-semibold text-body">{done ? 'Import complete' : 'Preview'}</h3>
      <p className="mt-1 mb-0 text-[11px] text-subtle">{totals.rows} rows read.</p>
      <dl className="mt-3 mb-0 grid grid-cols-3 gap-[10px] max-[760px]:grid-cols-1">
        {counts.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-page px-3 py-2">
            <dt className="text-[10px] font-[650] text-muted">{label}</dt>
            <dd className="m-0 text-[18px] font-semibold text-body">{value}</dd>
          </div>
        ))}
      </dl>
      <SummaryList title="Added per type"
        items={summary.groups.map(group => `${group.category} · ${group.type}: ${group.added}`)} />
      <SummaryList title="New categories" items={summary.categories_created} />
      <SummaryList title="New equipment types"
        items={summary.types_created.map(type => `${type.category} · ${type.name}`)} />
      <SummaryList title="On loan in spreadsheet"
        note={done ? 'Imported as Available. Check each one out to its borrower.' : 'These will be imported as Available.'}
        items={summary.flagged.map(row =>
          `${row.sheet}, row ${row.row}: ${row.name}${row.asset_identifier ? ` (${row.asset_identifier})` : ''}`)} />
      <SummaryList title="Rejected rows"
        note={shownRejected < totals.rejected ? `Showing the first ${shownRejected} of ${totals.rejected}.` : undefined}
        items={summary.rejected.map(row => `${row.sheet}, row ${row.row}: ${row.reason}`)} />
    </section>
  )
}
