import { useQuery } from '@tanstack/react-query'
import { api } from '@webshop/shared'
import { Plus } from 'lucide-react'
import { readPage, useConfig } from '../../../api/queries.ts'
import { useFilters } from '../../../hooks/useFilters.ts'
import { readSearch } from '../../../lib/address.ts'
import { ButtonLink } from '../../../ui/controls.tsx'
import { Checkbox } from '../../../ui/fields.tsx'
import { PageHeading } from '../../../ui/page.tsx'
import { Select, type SelectOption } from '../../../ui/Select.tsx'
import { SearchForm } from '../../../ui/shopParts.tsx'
import { BUTTON_ICON } from '../../../ui/styles.ts'
import { Listing } from '../../components/Listing.tsx'
import { Table } from '../../components/Table.tsx'
import { lowStockWords } from '../../lib/lowStockWords.ts'
import { ProductRow } from '../components/ProductRow.tsx'

const STATES: SelectOption<'' | 'true' | 'false'>[] = [{ value: '', label: 'Active and inactive' }, { value: 'true', label: 'Active' }, { value: 'false', label: 'Inactive' }]
const COLUMNS = [{ title: 'Product' }, { title: 'Status' }, { title: 'In stock', isNumber: true }, { title: 'Price', isNumber: true }]

export function Component() {
  const { lowStock } = useConfig()
  const { get, page, set } = useFilters()
  const search = readSearch(get)
  const isLowStock = get('lowStock') === 'true'
  const isActive = STATES.find(({ value }) => value === get('isActive'))?.value || undefined
  const products = useQuery(readPage(api.admin.products, { query: { page, pageSize: 20, search, isActive, ...(isLowStock && { lowStock: 'true' }) } }))
  return (
    <>
      <PageHeading title="Products"><ButtonLink look="primary" to="/admin/products/new"><Plus size={BUTTON_ICON} aria-hidden />Add product</ButtonLink></PageHeading>
      <div className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-3">
        <SearchForm label="Name, brand or category" value={search} onSearch={(text) => set({ search: text })} className="min-w-0 flex-[1_1_16rem]" />
        <Select label="Status" isLabelHidden value={isActive ?? ''} options={STATES} onChange={(value) => set({ isActive: value })} className="flex-[1_1_12rem] sm:max-w-56" />
        <Checkbox label={lowStockWords(lowStock).only} value={isLowStock} onChange={(isOn) => set({ lowStock: isOn ? 'true' : '' })} />
      </div>
      <Listing
        query={products} one="product" isFiltered={Boolean(search || isActive || isLowStock)}
        onReset={() => set(products.data?.totalCount ? {} : { search: '', isActive: '', lowStock: '' })}
      >
        {(items) => <Table label="Products" columns={COLUMNS}>{items.map((product) => <ProductRow key={product.id} product={product} />)}</Table>}
      </Listing>
    </>
  )
}
