import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AssetRecord } from '../features/assets/api'
import AssetArchiveToggle from '../features/assets/components/AssetArchiveToggle'
import AssetSearchToolbar from '../features/assets/components/AssetSearchToolbar'
import AssetTable from '../features/assets/components/AssetTable'
import AssetViewBy from '../features/assets/components/AssetViewBy'

function makeAsset(overrides: Partial<AssetRecord> = {}): AssetRecord {
  return {
    asset_id: 1,
    asset_identifier: 'ECE-OSC-001',
    name: 'Rigol DS1054Z',
    serial_number: '',
    acquisition_date: '2022-09-01',
    status: 'Available',
    is_deleted: false,
    equipment_type: {
      type_id: 3,
      name: 'Oscilloscope',
      description: 'Digital storage oscilloscope',
      category: { category_id: 2, name: 'Test & Measurement' },
    },
    ...overrides,
  }
}

const noop = () => {}

function renderTable(props: Partial<Parameters<typeof AssetTable>[0]> = {}) {
  return renderToString(
    <AssetTable
      appliedSearch=""
      assets={[makeAsset()]}
      errorMessage=""
      isLoading={false}
      hasActiveFilters={false}
      onSelectAsset={noop}
      selectedAssetId={null}
      {...props}
    />,
  )
}

describe('AssetTable layout', () => {
  it('shows the mockup columns and the asset fields', () => {
    const html = renderTable()

    for (const header of ['Asset ID', 'Asset Name', 'Category', 'Equipment Type', 'Status']) {
      expect(html).toContain(`>${header}</th>`)
    }
    expect(html).not.toContain('Acquisition Date')
    expect(html).toContain('ECE-OSC-001')
    expect(html).toContain('Rigol DS1054Z')
    expect(html).toContain('Test &amp; Measurement')
    expect(html).toContain('Oscilloscope')
  })

  it.each([
    ['Available', 'Available', 'badge-success'],
    ['On_Loan', 'On Loan', 'badge-warning'],
    ['Under_Maintenance', 'Under Maintenance', 'badge-danger'],
    ['Retired', 'Retired', 'badge-neutral'],
  ] as const)('shows %s as a "%s" badge', (status, label, toneClass) => {
    const html = renderTable({ assets: [makeAsset({ status })] })

    expect(html).toContain(toneClass)
    expect(html).toContain(label)
    if (label !== status) {
      expect(html).not.toContain(status)
    }
  })

  it('shows the empty and no-match messages', () => {
    expect(renderTable({ assets: [] })).toContain('No active assets are available.')
    expect(renderTable({ assets: [], appliedSearch: 'X-1' })).toContain(
      'No assets match the current search and filters.',
    )
    expect(renderTable({ assets: [], hasActiveFilters: true })).toContain(
      'No assets match the current search and filters.',
    )
  })

  it('leaves the error to the page instead of showing an empty message', () => {
    const html = renderTable({ assets: [], errorMessage: 'Could not connect' })

    expect(html).not.toContain('No active assets')
    expect(html).not.toContain('could not be loaded')
  })

  it('does not show the empty message while loading', () => {
    expect(renderTable({ assets: [], isLoading: true })).not.toContain('No active assets')
  })
})

describe('Assets page controls', () => {
  it('shows enabled search and filters controls', () => {
    const html = renderToString(
      <AssetSearchToolbar
        assetIdentifier=""
        isLoading={false}
        onAssetIdentifierChange={noop}
        onClear={noop}
        onSearch={noop}
        categories={[{ category_id: 1, name: 'Tools' }]}
        equipmentTypes={[]}
        filters={{}}
        isLoadingOptions={false}
        filterError=""
        onApplyFilters={noop}
        onResetFilters={noop}
      />,
    )

    expect(html).toContain('Search asset ID or name...')
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"/)
    expect(html).not.toContain('Filtering is not available yet')
    expect(html).toContain('Filters')
  })

  it('shows a checked, enabled Include Archived checkbox when selected', () => {
    const html = renderToString(
      <AssetArchiveToggle checked onChange={noop} />,
    )

    expect(html).toContain('Include Archived')
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*checked=""/)
    expect(html).not.toMatch(/<input[^>]*disabled=""/)
  })

  it('distinguishes an archived Retired asset from an active Retired asset', () => {
    const html = renderTable({
      assets: [makeAsset({ is_deleted: true, status: 'Retired' })],
    })

    expect(html).toContain('Archived')
    expect(html).toContain('Retired')
  })

  it('shows View by with the List, Category, and Equipment Type options', () => {
    const html = renderToString(<AssetViewBy value="category" onChange={noop} />)

    expect(html).toContain('View by')
    expect(html).not.toMatch(/<select[^>]*disabled=""/)
    expect(html).toContain('<option value="list">List</option>')
    expect(html).toContain('<option value="category" selected="">Category</option>')
    expect(html).toContain('<option value="type">Equipment Type</option>')
  })
})
