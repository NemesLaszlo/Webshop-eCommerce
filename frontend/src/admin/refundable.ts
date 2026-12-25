import type { AdminOrderDTO } from '@webshop/shared'

/** What was paid and has not gone back yet. */
export const remainingOf = ({ totals, refundedAmount }: AdminOrderDTO): number => totals.total - refundedAmount

/** As on the server. A cancelled order has a refund when its money came too late, and when that refund failed, somebody has to repeat it. */
export const canRefund = (order: AdminOrderDTO): boolean =>
  order.paymentIntentId !== null && remainingOf(order) > 0
  && (['paid', 'shipped', 'delivered'].includes(order.status) || (order.status === 'cancelled' && order.refunds.length > 0))
