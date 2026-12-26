import { takesWithdrawal, type AdminWithdrawalDTO, type OrderDTO, type OrderLineDTO, type WithdrawalDTO } from '@webshop/shared'

/** The statement of the customer that the shop has not decided on yet, or null. */
export const openWithdrawal = ({ withdrawal }: Pick<OrderDTO, 'withdrawal'>): WithdrawalDTO | null => (withdrawal?.closedAt === null ? withdrawal : null)

/** What the page to withdraw from an order shows: the statement to confirm, or why there is none. It is also `possible` to add items to an open one. */
export type WithdrawalState = 'possible' | 'open' | 'bankIsWorking' | 'unpaid' | 'cancelled' | 'refunded'

export function withdrawalState(order: OrderDTO): WithdrawalState {
  if (takesWithdrawal(order)) return 'possible'
  // Before the status: a customer who withdrew and has the money back wants to read that the statement arrived.
  if (openWithdrawal(order)) return 'open'
  if (order.status === 'cancelled' || order.status === 'refunded') return order.status
  return order.isPaymentProcessing ? 'bankIsWorking' : 'unpaid'
}

/** The lines that a statement names. Null when it is for the whole order. */
export const withdrawnLines = (lines: OrderLineDTO[], productIds: string[] | null): OrderLineDTO[] | null =>
  productIds && lines.filter(({ productId }) => productIds.includes(productId))

/** What the customer can still withdraw from, and what they did already. A request that the shop closed does not count. */
export function splitLines({ lines, withdrawal }: Pick<OrderDTO, 'lines' | 'withdrawal'>): { withdrawn: OrderLineDTO[]; left: OrderLineDTO[] } {
  const open = openWithdrawal({ withdrawal })
  const withdrawn = open ? withdrawnLines(lines, open.productIds) ?? lines : []
  return { withdrawn, left: lines.filter((line) => !withdrawn.includes(line)) }
}

/** Whether a later statement took the place of this one. It is closed then, but by no admin. */
export const isReplaced = ({ closedAt, closedBy }: Pick<AdminWithdrawalDTO, 'closedAt' | 'closedBy'>): boolean => closedAt !== null && closedBy === null

/** Whether the day is over, where the admin is. The money can still be sent on the day itself. */
export const isDayOver = (day: string, now = new Date()): boolean => new Date(day).setHours(24, 0, 0, 0) <= now.getTime()
