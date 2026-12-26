import { isRefundable, type AdminOrderDTO } from '@webshop/shared'

/**
 * What can be paid back now. The server says it, because it knows the disputes. Only the version before does not, which can still answer
 * while the shop is being updated.
 */
export const remainingOf = ({ refundable, totals, refundedAmount }: Omit<AdminOrderDTO, 'refundable'> & { refundable?: number }): number =>
  refundable ?? totals.total - refundedAmount

export const canRefund = (order: AdminOrderDTO): boolean => isRefundable(order) && order.paymentIntentId !== null && remainingOf(order) > 0

/** Whether an admin can record that owed money was paid back without Stripe. */
export const canSettle = ({ moneyBack: { owed, isWaitingForBank } }: AdminOrderDTO): boolean => owed > 0 && !isWaitingForBank
