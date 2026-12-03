import Panel from '../../../components/ui/Panel'
import AnnualBorrowerRosterImport from './AnnualBorrowerRosterImport'
import EquipmentSpreadsheetImport from './EquipmentSpreadsheetImport'

export default function ImportRecordsPanel() {
  return (
    <Panel
      label="Import records"
      className="grid grid-cols-2 items-start gap-[10px] p-[22px] max-[760px]:grid-cols-1"
    >
      <AnnualBorrowerRosterImport />
      <EquipmentSpreadsheetImport />
    </Panel>
  )
}
