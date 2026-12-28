import { formatNumber } from '../../lib/format.ts'

/** What the admin pages call products with `limit` pieces or fewer. With 0, those are only the ones that are sold out. */
export const lowStockWords = (limit: number) => (limit === 0
  ? { name: 'Sold out', some: 'None left of these products.', none: 'No product is sold out.', list: 'Sold-out products', all: 'All sold-out products', only: 'Only sold out' }
  : {
    name: 'Running out', some: `${formatNumber(limit)} or fewer left.`, none: 'There is enough of every product.', list: 'Products running out', all: 'All products with low stock',
    only: 'Only low stock',
  })
