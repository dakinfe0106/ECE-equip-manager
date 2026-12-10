import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import CategoriesPage from '../pages/CategoriesPage'
import type { Category, EquipmentType } from '../features/categories/api'
import CategoryTable from '../features/categories/components/CategoryTable'
import CategoryTypesDialog from '../features/categories/components/CategoryTypesDialog'
import EquipmentTypeTable from '../features/categories/components/EquipmentTypeTable'
import { withAuth } from './authTestUtils'

describe('Categories page components', () => {
  const html = renderToString(
    <MemoryRouter>{withAuth(<CategoriesPage />)}</MemoryRouter>,
  )

  it('shows the archived filter and category search', () => {
    expect(html).toContain('>Categories</h1>')
    expect(html).toContain('Include Archived')
    expect(html).toContain('placeholder="Search categories..."')
  })

  it('keeps the legacy page read-only', () => {
    expect(html).not.toContain('>Archive</button>')
    expect(html).not.toContain('>Restore</button>')
  })
})

describe('CategoryTable', () => {
  const categories: Category[] = [
    { category_id: 1, name: 'Tools', is_deleted: false, equipment_type_count: 2 },
    { category_id: 12, name: 'Old Stock', is_deleted: true, equipment_type_count: 1 },
    { category_id: 3, name: 'Power', is_deleted: false, equipment_type_count: 0 },
  ]
  const render = (list: Category[], errorMessage = '') =>
    renderToString(
      <CategoryTable
        categories={list}
        canManage
        emptyMessage="There are no categories yet."
        errorMessage={errorMessage}
        isLoading={false}
        onSelectCategory={() => {}}
        onArchive={() => {}}
        onRestore={() => {}}
      />,
    )
  const html = render(categories)

  it('shows lifecycle and dependency columns', () => {
    for (const heading of ['ID', 'Category Name', 'Active Equipment Types', 'Status', 'Actions']) {
      expect(html).toContain(`>${heading}</th>`)
    }
  })

  it('shows one row per category with a two-digit ID', () => {
    expect(html.match(/<tr/g)).toHaveLength(4)
    expect(html).toContain('>01</td>')
    expect(html).toContain('>12</td>')
  })

  it('opens the equipment type dialog from the category name', () => {
    const nameButtons = html.match(/<button[^>]*aria-haspopup="dialog"[^>]*>[^<]*<\/button>/g) ?? []

    expect(nameButtons).toHaveLength(3)
    expect(nameButtons.join('')).toContain('>Old Stock</button>')
    expect(html).toContain('Archive each active type before archiving this category.')
  })

  it('disables category archive while active equipment types remain', () => {
    expect(html).toMatch(/aria-label="Archive Tools"[^>]*disabled/)
    expect(html).toContain('aria-label="Restore Old Stock"')
    expect(html).toMatch(/aria-label="Archive Power"[^>]*>/)
  })

  it('marks archived categories differently from active ones', () => {
    expect(html.match(/>Active<\/span>/g)).toHaveLength(2)
    expect(html.match(/>Archived<\/span>/g)).toHaveLength(1)
  })

  it('hides lifecycle actions for a view-only user', () => {
    const viewOnly = renderToString(
      <CategoryTable
        categories={categories}
        canManage={false}
        emptyMessage="There are no categories yet."
        errorMessage=""
        isLoading={false}
        onSelectCategory={() => {}}
        onArchive={() => {}}
        onRestore={() => {}}
      />,
    )
    expect(viewOnly).not.toContain('aria-label="Archive Tools"')
    expect(viewOnly).not.toContain('aria-label="Restore Old Stock"')
  })

  it('shows the empty message or load failure appropriately', () => {
    expect(render([])).toContain('There are no categories yet.')
    expect(render([], 'failed')).toContain('The category list could not be loaded.')
  })
})

describe('EquipmentTypeTable', () => {
  const category = { category_id: 2, name: 'Lab Gear' }
  const types: EquipmentType[] = [
    {
      type_id: 3,
      name: 'Oscilloscope',
      description: 'Bench scope',
      is_deleted: false,
      active_asset_count: 2,
      category,
    },
    {
      type_id: 14,
      name: 'Multimeter',
      description: '',
      is_deleted: true,
      active_asset_count: 0,
      category,
    },
  ]
  const render = (equipmentTypes: EquipmentType[], categoryIsArchived = false) =>
    renderToString(
      <EquipmentTypeTable
        equipmentTypes={equipmentTypes}
        canManage
        categoryIsArchived={categoryIsArchived}
        onArchive={() => {}}
        onRestore={() => {}}
      />,
    )

  it('shows status and active asset counts with lifecycle actions', () => {
    const html = render(types)
    const text = html.replace(/<!--.*?-->/g, '')

    for (const heading of ['ID', 'Name', 'Description', 'Active Assets', 'Status', 'Actions']) {
      expect(html).toContain(`>${heading}</th>`)
    }
    expect(html).toContain('>03</td>')
    expect(html).toContain('>14</td>')
    expect(text).toContain('2 active assets')
    expect(html).toContain('Archive each active asset first. Retired assets are included.')
    expect(html).toContain('aria-label="Restore Multimeter"')
  })

  it('disables restoring a type when its category is archived', () => {
    const archivedType: EquipmentType = {
      ...types[1],
      is_deleted: true,
      active_asset_count: 0,
    }
    const html = render([archivedType], true)

    expect(html).toMatch(/aria-label="Restore Multimeter"[^>]*disabled/)
    expect(html).toContain('Restore the parent category first.')
  })

  it('shows a dash for a type without a description', () => {
    expect(render([types[1]])).toContain('>—</td>')
  })

  it('shows no-results copy when a category has no matching types', () => {
    expect(render([])).toContain('No equipment types match this search.')
  })
})

describe('CategoryTypesDialog', () => {
  const tools: Category = {
    category_id: 1,
    name: 'Tools',
    is_deleted: false,
    equipment_type_count: 2,
  }

  it('is an accessible modal named after the category', () => {
    const html = renderToString(
      <CategoryTypesDialog
        category={tools}
        includeArchived
        canManage={false}
        refreshKey={0}
        onClose={() => {}}
        onArchive={() => {}}
        onRestore={() => {}}
      />,
    )

    expect(html).toContain('role="dialog"')
    expect(html).toContain('aria-modal="true"')
    expect(html).toContain('aria-labelledby="category-types-title"')
    expect(html).toContain('id="category-types-title">Tools</h2>')
    expect(html).toContain('Equipment types and their active asset counts.')
  })

})
