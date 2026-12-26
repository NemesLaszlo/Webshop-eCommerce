import { isRefundable, NOT_CHECKED_AT_STRIPE, type AdminOrderDTO } from '@webshop/shared'

/**
 * What can be paid back now. The server says it, because it knows the disputes. Only the version before does not, which can still answer
 * while the shop is being updated.
 */
export const remainingOf = ({ refundable, totals, refundedAmount }: Omit<AdminOrderDTO, 'refundable'> & { refundable?: number }): number =>
  refundable ?? totals.total - refundedAmount

export const canRefund = (order: AdminOrderDTO): boolean => isRefundable(order) && order.paymentIntentId !== null && remainingOf(order) > 0

/** Whether an admin can record that owed money was paid back without Stripe. */
export const canSettle = ({ moneyBack: { owed, isWaitingForBank } }: AdminOrderDTO): boolean => owed > 0 && !isWaitingForBank

/** What to do after it was recorded. Only the new lines of the history count, because an older record can be one that could not be checked. */
export function settledText(before: AdminOrderDTO, { events }: AdminOrderDTO, amount: string): string {
  const isUnchecked = events.slice(before.events.length).some(({ note }) => note === NOT_CHECKED_AT_STRIPE)
  const text = isUnchecked
    ? `It is recorded, but the shop could not check it: the payment is in another Stripe account. Look there first. If the money did not go back already, send ${amount} to the customer.`
    : `It is recorded. Now send ${amount} to the customer.`
  return before.personalDataRemovedAt ? text : `${text} They get an email that it comes another way.`
}
