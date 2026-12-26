import type { ProductOrder } from '@webshop/shared'
import { SlidersHorizontal } from 'lucide-react'
import { useId, useState } from 'react'
import { useCategories } from '../api/queries.ts'
import { Button } from '../ui/controls.tsx'
import { Checkbox } from '../ui/fields.tsx'
import { Select } from '../ui/Select.tsx'
import { SearchForm } from '../ui/shopParts.tsx'
import type { Filters } from './readFilters.ts'
import { PriceRange } from './PriceRange.tsx'

const ORDERS: { value: ProductOrder; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'priceAscending', label: 'Price: low to high' },
  { value: 'priceDescending', label: 'Price: high to low' },
  { value: 'rating', label: 'Best rated' },
  { value: 'name', label: 'Name' },
]

export function CatalogFilters({ filters, onChange }: { filters: Filters; onChange: (values: Record<string, string>) => void }) {
  const categories = useCategories()
  const moreId = useId()
  const isUsed = Boolean(filters.inStock) || filters.minPrice !== undefined || filters.maxPrice !== undefined
  const [isOpen, setOpen] = useState(isUsed)
  const [wasUsed, setWasUsed] = useState(isUsed)
  // A filter can come from the address later too, for example with the Back button. It must not work where nobody sees it.
  if (wasUsed !== isUsed) {
    setWasUsed(isUsed)
    if (isUsed) setOpen(true)
  }
  // The one in the address is shown even when its last product is gone.
  const names = new Set([...categories.map((category) => category.name), ...(filters.category ? [filters.category] : [])])

  return (
    <div className="mb-5 space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-[1fr_12rem_12rem]">
        <SearchForm label="Search products" value={filters.search} onSearch={(search) => onChange({ search })} className="col-span-2 md:col-span-1" />
        <Select
          label="Category" isLabelHidden value={filters.category} onChange={(category) => onChange({ category })}
          options={[{ value: '', label: 'All categories' }, ...[...names].map((name) => ({ value: name, label: name }))]}
        />
        <Select label="Sort by" isLabelHidden value={filters.order} onChange={(order) => onChange({ order: order === 'newest' ? '' : order })} options={ORDERS} />
      </div>
      {/* On a phone they would push the products out of view. */}
      <Button className="w-full sm:hidden" aria-expanded={isOpen} aria-controls={moreId} onClick={() => setOpen(!isOpen)}>
        <SlidersHorizontal size={16} aria-hidden />
        {isOpen ? 'Fewer filters' : 'More filters'}
      </Button>
      <div id={moreId} className={`flex-wrap items-start gap-x-6 gap-y-3 sm:flex ${isOpen ? 'flex' : 'hidden'}`}>
        <PriceRange
          // The fields start again when the address changes, for example with the Back button.
          key={`${filters.minPrice} ${filters.maxPrice}`} min={filters.minPrice} max={filters.maxPrice}
          onChange={(min, max) => onChange({ minPrice: min?.toString() ?? '', maxPrice: max?.toString() ?? '' })}
        />
        <div className="flex min-h-10 items-center"><Checkbox label="In stock only" value={filters.inStock === 'true'} onChange={(isOn) => onChange({ inStock: isOn ? 'true' : '' })} /></div>
      </div>
    </div>
  )
}
