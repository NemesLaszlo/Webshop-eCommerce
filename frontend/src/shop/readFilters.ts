import { PRODUCT_ORDERS, type ProductOrder } from '@webshop/shared'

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
  search: get('search').slice(0, 100),
  category: get('category').slice(0, 60),
  order: PRODUCT_ORDERS.find((order) => order === get('order')) ?? 'newest',
  inStock: get('inStock') === 'true' ? 'true' : undefined,
  minPrice: readAmount(get('minPrice')),
  maxPrice: readAmount(get('maxPrice')),
})

/** Prices are in the smallest unit of the currency, as in the API. */
const readAmount = (text: string) => (/^\d{1,8}$/.test(text) ? Number(text) : undefined)
