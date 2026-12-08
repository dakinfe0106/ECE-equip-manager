import type { Category } from '../api'
import StatusBadge from './StatusBadge'

const headerBaseClassName =
  'h-10 bg-[#f7f9fc] px-[14px] text-[9px] font-[650] tracking-[0.15px] text-[#758196]'
const headerClassName = `${headerBaseClassName} text-left`
const cellClassName = 'h-12 border-t border-[#edf0f4] px-[14px] text-[10px]'

interface CategoryTableProps {
  categories: Category[]
  canManage: boolean
  emptyMessage: string
  isLoading: boolean
  errorMessage: string
  onSelectCategory: (category: Category) => void
  onArchive: (category: Category) => void
  onRestore: (category: Category) => void
}

function describeTypeCount(count: number): string {
  if (count === 0) return 'No types'
  return `${count} ${count === 1 ? 'type' : 'types'}`
}

export default function CategoryTable({
  categories,
  canManage,
  emptyMessage,
  isLoading,
  errorMessage,
  onSelectCategory,
  onArchive,
  onRestore,
}: CategoryTableProps) {
  return (
    <div className="min-h-0 flex-1 overflow-auto border-t border-[#e8edf3]">
      <table className="w-full border-collapse text-left text-[#4c596d] whitespace-nowrap">
        <thead>
          <tr>
            <th className={`${headerClassName} pl-[19px]`} scope="col">ID</th>
            <th className={headerClassName} scope="col">Category Name</th>
            <th className={headerClassName} scope="col">Active Equipment Types</th>
            <th className={headerClassName} scope="col">Status</th>
            {canManage && (
              <th className={`${headerBaseClassName} text-center`} scope="col">Actions</th>
            )}
          </tr>
        </thead>
        <tbody>
          {categories.map((category) => (
            <tr key={category.category_id} className="hover:bg-[#f8faff]">
              <td className={`${cellClassName} pl-[19px] tabular-nums text-[#8a96a7]`}>
                {category.category_id.toString().padStart(2, '0')}
              </td>
              <td className={cellClassName}>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  className="cursor-pointer py-[3px] text-[10px] font-[650] text-[#2871da] hover:text-[#174fa1] hover:underline focus-visible:outline-2 focus-visible:outline-[#347ee9] focus-visible:outline-offset-[3px]"
                  onClick={() => onSelectCategory(category)}
                >
                  {category.name}
                </button>
                <span className="ml-2 text-[9px] text-[#8a96a7]">
                  {describeTypeCount(category.equipment_type_count)}
                </span>
              </td>
              <td className={`${cellClassName} whitespace-normal`}>
                <span>
                  {category.equipment_type_count}{' '}
                  {category.equipment_type_count === 1
                    ? 'active equipment type'
                    : 'active equipment types'}
                </span>
                {!category.is_deleted && category.equipment_type_count > 0 && (
                  <p className="mb-0 mt-1 max-w-[280px] text-[9px] text-warning">
                    Archive each active type before archiving this category.
                  </p>
                )}
              </td>
              <td className={cellClassName}>
                <StatusBadge isDeleted={category.is_deleted} />
              </td>
              {canManage && (
                <td className={cellClassName}>
                  <div className="flex items-center justify-center gap-3">
                    {category.is_deleted ? (
                      <button
                        type="button"
                        aria-label={`Restore ${category.name}`}
                        className="rounded px-2 py-1 text-[10px] font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                        onClick={() => onRestore(category)}
                      >
                        Restore
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Archive ${category.name}`}
                        title={
                          category.equipment_type_count
                            ? 'Archive each active equipment type first.'
                            : undefined
                        }
                        disabled={category.equipment_type_count > 0}
                        className="rounded px-2 py-1 text-[10px] font-semibold text-danger hover:underline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 disabled:no-underline"
                        onClick={() => onArchive(category)}
                      >
                        Archive
                      </button>
                    )}
                  </div>
                </td>
              )}
            </tr>
          ))}
          {!isLoading && categories.length === 0 && (
            <tr>
              <td
                className="h-[116px] border-t border-[#edf0f4] px-[14px] text-center text-[10px] text-[#8792a2] whitespace-normal"
                colSpan={canManage ? 5 : 4}
              >
                {errorMessage ? 'The category list could not be loaded.' : emptyMessage}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
