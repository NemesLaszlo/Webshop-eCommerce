import { api, type AddressDTO } from '@webshop/shared'
import { useQuery } from '@tanstack/react-query'
import { call } from '../../api/client.ts'

/** Where the last order went, or null. It only saves typing, so without an answer the form is simply empty. */
export const useLastAddress = () =>
  useQuery({
    queryKey: [api.orders.list.path, 'last address'],
    retry: false,
    queryFn: async ({ signal }): Promise<AddressDTO | null> => {
      const { items: [last] } = await call(api.orders.list, { query: { pageSize: 1 } }, signal)
      return last ? (await call(api.orders.get, { params: { id: last.id } }, signal)).shippingAddress : null
    },
  })
