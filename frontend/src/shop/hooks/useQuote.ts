import { api, type CartItemDTO } from '@webshop/shared'
import { useQuery } from '@tanstack/react-query'
import { readPage } from '../../api/queries.ts'

/** What the cart costs now. While a new answer is on its way, the last one stays. */
export const useQuote = (items: CartItemDTO[]) =>
  // Prices and stock change at any time, so it is asked again whenever a page with a cart opens.
  useQuery({ ...readPage(api.orders.quote, { body: { items } }), staleTime: 0, enabled: items.length > 0 })
