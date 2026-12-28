import type { ProductOrder } from '@webshop/shared'
import { SlidersHorizontal } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '../../ui/controls.tsx'
import { Checkbox } from '../../ui/fields.tsx'
import { Select } from '../../ui/Select.tsx'
import { SearchForm } from '../../ui/shopParts.tsx'
import { BUTTON_ICON } from '../../ui/styles.ts'
import type { Filters } from '../lib/readFilters.ts'
import { CategoryChoice } from './CategoryChoice.tsx'
import { PriceRange } from './PriceRange.tsx'

const ORDERS: { value: ProductOrder; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'priceAscending', label: 'Price: low to high' },
  { value: 'priceDescending', label: 'Price: high to low' },
  { value: 'rating', label: 'Best rated' },
  { value: 'name', label: 'Name' },
]

export function CatalogFilters({ filters, onChange }: { filters: Filters; onChange: (values: Record<string, string>) => void }) {
  const moreId = useId()
  const isUsed = Boolean(filters.inStock) || filters.minPrice !== undefined || filters.maxPrice !== undefined
  const [isOpen, setOpen] = useState(isUsed)
  const [wasUsed, setWasUsed] = useState(isUsed)
  // A filter can come from the address later too, for example with the Back button. It must not work where nobody sees it.
  if (wasUsed !== isUsed) {
    setWasUsed(isUsed)
    if (isUsed) setOpen(true)
  }

  return (
    <div className="mb-5 space-y-3">
      <CategoryChoice value={filters.category} onChange={(category) => onChange({ category })} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_13rem]">
        <SearchForm label="Search products" value={filters.search} onSearch={(search) => onChange({ search })} className="col-span-2 sm:col-span-1" />
        <Select label="Sort by" isLabelHidden value={filters.order} onChange={(order) => onChange({ order: order === 'newest' ? '' : order })} options={ORDERS} />
        {/* On a phone they would push the products out of view. */}
        <Button className="sm:hidden" aria-expanded={isOpen} aria-controls={moreId} onClick={() => setOpen(!isOpen)}>
          <SlidersHorizontal size={BUTTON_ICON} aria-hidden />
          {isOpen ? 'Fewer filters' : 'More filters'}
        </Button>
      </div>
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
