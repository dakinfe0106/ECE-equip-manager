import type { EquipmentType } from '../api'
import StatusBadge from './StatusBadge'

const headerClassName =
  'h-10 bg-[#f7f9fc] px-[14px] text-left text-[9px] font-[650] tracking-[0.15px] text-[#758196]'
const cellClassName = 'h-12 border-t border-[#edf0f4] px-[14px] text-[10px]'

interface EquipmentTypeTableProps {
  equipmentTypes: EquipmentType[]
  canManage: boolean
  categoryIsArchived: boolean
  onArchive: (equipmentType: EquipmentType) => void
  onRestore: (equipmentType: EquipmentType) => void
}

export default function EquipmentTypeTable({
  equipmentTypes,
  canManage,
  categoryIsArchived,
  onArchive,
  onRestore,
}: EquipmentTypeTableProps) {
  return (
    <div className="min-h-0 flex-1 overflow-auto border-t border-[#e8edf3]">
      <table className="w-full border-collapse text-left text-[#4c596d] whitespace-nowrap">
        <thead>
          <tr>
            <th className={`${headerClassName} pl-[19px]`} scope="col">ID</th>
            <th className={headerClassName} scope="col">Name</th>
            <th className={headerClassName} scope="col">Description</th>
            <th className={headerClassName} scope="col">Active Assets</th>
            <th className={headerClassName} scope="col">Status</th>
            {canManage && (
              <th className={`${headerClassName} text-center`} scope="col">Actions</th>
            )}
          </tr>
        </thead>
        <tbody>
          {equipmentTypes.map((equipmentType) => (
            <tr key={equipmentType.type_id} className="border-t border-[#edf0f4] hover:bg-[#f8faff]">
              <td className={`${cellClassName} pl-[19px] tabular-nums text-[#8a96a7]`}>
                {equipmentType.type_id.toString().padStart(2, '0')}
              </td>
              <td className={`${cellClassName} font-[570] text-[#39465a]`}>{equipmentType.name}</td>
              <td className={`${cellClassName} whitespace-normal`}>
                {equipmentType.description || '—'}
              </td>
              <td className={`${cellClassName} whitespace-normal`}>
                <span>
                  {equipmentType.active_asset_count}{' '}
                  {equipmentType.active_asset_count === 1 ? 'active asset' : 'active assets'}
                </span>
                {!equipmentType.is_deleted && equipmentType.active_asset_count > 0 && (
                  <p className="mb-0 mt-1 max-w-[280px] text-[9px] text-warning">
                    Archive each active asset first. Retired assets are included.
                  </p>
                )}
              </td>
              <td className={cellClassName}>
                <StatusBadge isDeleted={equipmentType.is_deleted} />
              </td>
              {canManage && (
                <td className={cellClassName}>
                  {equipmentType.is_deleted ? (
                    <button
                      type="button"
                      aria-label={`Restore ${equipmentType.name}`}
                      title={
                        categoryIsArchived
                          ? 'Restore the parent category first.'
                          : undefined
                      }
                      disabled={categoryIsArchived}
                      className="rounded px-2 py-1 text-[10px] font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 disabled:no-underline"
                      onClick={() => onRestore(equipmentType)}
                    >
                      Restore
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Archive ${equipmentType.name}`}
                      title={
                        equipmentType.active_asset_count
                          ? 'Archive each active asset first. Retired assets are included.'
                          : undefined
                      }
                      disabled={equipmentType.active_asset_count > 0}
                      className="rounded px-2 py-1 text-[10px] font-semibold text-danger hover:underline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 disabled:no-underline"
                      onClick={() => onArchive(equipmentType)}
                    >
                      Archive
                    </button>
                  )}
                  {equipmentType.is_deleted && categoryIsArchived && (
                    <p className="mb-0 mt-1 max-w-[180px] text-[9px] text-warning">
                      Restore the parent category first.
                    </p>
                  )}
                  {!equipmentType.is_deleted && equipmentType.active_asset_count > 0 && (
                    <p className="mb-0 mt-1 max-w-[180px] text-[9px] text-warning">
                      {equipmentType.active_asset_count}{' '}
                      {equipmentType.active_asset_count === 1 ? 'asset blocks' : 'assets block'} archive.
                    </p>
                  )}
                </td>
              )}
            </tr>
          ))}
          {equipmentTypes.length === 0 && (
            <tr>
              <td
                className="h-[116px] border-t border-[#edf0f4] px-[14px] text-center text-[10px] text-[#8792a2] whitespace-normal"
                colSpan={canManage ? 6 : 5}
              >
                No equipment types match this search.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
