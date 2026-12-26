import { MAX_AMOUNT, MAX_CATEGORY_LENGTH, PRODUCT_ORDERS, type ProductOrder } from '@webshop/shared'
import { readSearch, readText } from '../lib/address.ts'

export interface Filters {
  search: string
  category: string
  order: ProductOrder
  inStock: 'true' | undefined
  minPrice: number | undefined
  maxPrice: number | undefined
}

/** Every filter in the address, empty. */
export const NO_FILTERS = { search: '', category: '', order: '', inStock: '', minPrice: '', maxPrice: '' }

/** Anybody can write anything into the address. What the server would refuse is left out. */
export const readFilters = (get: (name: string) => string): Filters => ({
  search: readSearch(get),
  category: readText(get('category'), MAX_CATEGORY_LENGTH),
  order: PRODUCT_ORDERS.find((order) => order === get('order')) ?? 'newest',
  inStock: get('inStock') === 'true' ? 'true' : undefined,
  minPrice: readAmount(get('minPrice')),
  maxPrice: readAmount(get('maxPrice')),
})

/** Prices are in the smallest unit of the currency, as in the API. */
const readAmount = (text: string) => (/^\d+$/.test(text) && Number(text) <= MAX_AMOUNT ? Number(text) : undefined)
