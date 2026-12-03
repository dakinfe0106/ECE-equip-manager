import Panel from '../../../components/ui/Panel'
import AnnualBorrowerRosterImport from './AnnualBorrowerRosterImport'

export default function ImportRecordsPanel() {
  return (
    <Panel
      label="Import records"
      className="grid grid-cols-2 gap-[10px] p-[22px] max-[760px]:grid-cols-1"
    >
      <AnnualBorrowerRosterImport />
      <article
        aria-labelledby="equipment-spreadsheet-import-title"
        className="rounded-[9px] border border-line bg-page p-4"
      >
        <h2
          id="equipment-spreadsheet-import-title"
          className="m-0 text-[13px] font-semibold text-body"
        >
          Equipment spreadsheet import is not available yet
        </h2>
        <p className="mt-1 mb-0 text-[11px] text-muted">
          Importing assets from an Excel spreadsheet is still in progress.
        </p>
      </article>
    </Panel>
  )
}
