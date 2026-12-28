import { api, type OrderDTO } from '@webshop/shared'
import { useQuery } from '@tanstack/react-query'
import { call, hasCode } from '../../api/client.ts'
import { read } from '../../api/queries.ts'

/** Whether the customer can pay it now. */
export const isPayable = (order: OrderDTO) => order.status === 'pendingPayment' && !order.isPaymentProcessing
const isProcessing = (order: OrderDTO | undefined) => order?.status === 'pendingPayment' && order.isPaymentProcessing

/**
 * An order of the customer. The server is told to ask Stripe when the customer comes back from there, and while the bank is still
 * working on the payment. In all other cases it knows the state already.
 */
export function useOrder(id: string, isBackFromStripe: boolean) {
  const request = { params: { id } }
  const query = read(api.orders.get, request)
  return useQuery({
    ...query,
    queryFn: async ({ client, signal }): Promise<OrderDTO> => {
      if (isBackFromStripe || isProcessing(client.getQueryData(query.queryKey))) {
        try {
          return await call(api.orders.refreshPayment, request, signal)
        } catch (error) {
          // Stripe does not answer, or was asked too often. The order can still be shown as the shop knows it.
          if (!hasCode(error, 'payment.unavailable', 'generic.too_many_requests')) throw error
        }
      }
      return call(api.orders.get, request, signal)
    },
    refetchInterval: ({ state }) => {
      // First often, then less: most payments take seconds, a direct debit takes days. The server allows 60 calls about payments in a
      // minute. This makes 5 in the first one and then one, and only in tabs that can be seen.
      if (isProcessing(state.data)) return Math.min(60_000, 3_000 * 1.5 ** state.dataUpdateCount)
      // Once the time to pay is over, the server cancels the order within a minute, and an open form has to go.
      const { status, reservedUntil } = state.data ?? {}
      return status === 'pendingPayment' && reservedUntil ? Math.max(15_000, Date.parse(reservedUntil) - Date.now()) : false
    },
  })
}
