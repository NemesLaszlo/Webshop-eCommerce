import { isRefundable, type AdminOrderDTO } from '@webshop/shared'

/** What was paid and has not gone back yet. */
export const remainingOf = ({ totals, refundedAmount }: AdminOrderDTO): number => totals.total - refundedAmount

export const canRefund = (order: AdminOrderDTO): boolean => isRefundable(order) && order.paymentIntentId !== null && remainingOf(order) > 0
