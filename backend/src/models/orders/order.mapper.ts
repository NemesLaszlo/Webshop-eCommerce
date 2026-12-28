import {
  WITHDRAWAL_PAYBACK_DAYS, type AdminOrderDTO, type AdminOrderSummaryDTO, type AdminWithdrawalDTO, type DisputeDTO, type OrderDTO, type OrderSummaryDTO, type RefundDTO,
  type WithdrawalDTO,
} from '@webshop/shared'
import { hasWithdrawalToPayBack, isTestOrder, isToBeShipped, withdrawalRequestOf } from '../../services/orders/order.store.ts'
import { contradictedRefundsOf, disputeStateOf, isBlocked, lostAmountOf, owedOf, refundableOf, sumOfRefunds } from '../../services/payments/orderMoney.ts'
import type { OrderDispute, OrderDocument, OrderRefund, OrderWithdrawal } from './order.document.ts'

const toText = (date: Date | null): string | null => date && date.toISOString()

/** Missing in the same orders as `paidWith` below. */
const removalDate = (order: OrderDocument): string | null => toText(order.personalDataRemovedAt ?? null)

const isDisputed = (order: OrderDocument): boolean => order.disputes.some(({ isOpen }) => isOpen)

const toMoneyBack = (order: OrderDocument): OrderDTO['moneyBack'] => {
  const owed = owedOf(order)
  return {
    paid: sumOfRefunds(order, ({ status }) => status === 'succeeded'),
    paidOutside: sumOfRefunds(order, ({ status, isOutsideStripe }) => status === 'succeeded' && isOutsideStripe === true),
    pending: sumOfRefunds(order, ({ status }) => status === 'pending'),
    owed,
    reversed: lostAmountOf(order),
    isWaitingForBank: owed > 0 && isBlocked(order),
  }
}

const toRefundDTO = ({ id, amount, status, reason, createdAt, isOutsideStripe = false }: OrderRefund, isSucceededAtStripe: boolean): RefundDTO =>
  ({ id, amount, status, reason, createdAt: createdAt.toISOString(), isOutsideStripe, isSucceededAtStripe })

const toRefundDTOs = (order: OrderDocument): RefundDTO[] => {
  const contradicted = contradictedRefundsOf(order)
  return order.refunds.map((refund) => toRefundDTO(refund, contradicted.has(refund.id)))
}

const toDisputeDTO = (dispute: OrderDispute): DisputeDTO => {
  const { id, amount = null, currency = null, dueBy = null, isRefundable = false } = dispute
  return { id, state: disputeStateOf(dispute), amount, currency, dueBy: toText(dueBy), isRefundable }
}

const toWithdrawalDTO = ({ statedAt, email, productIds, closedAt }: OrderWithdrawal): WithdrawalDTO =>
  ({ statedAt: statedAt.toISOString(), email, productIds: productIds && productIds.map((id) => id.toHexString()), closedAt: toText(closedAt) })

const toAdminWithdrawalDTO = (withdrawal: OrderWithdrawal): AdminWithdrawalDTO =>
  ({ ...toWithdrawalDTO(withdrawal), name: withdrawal.name, isSignedIn: withdrawal.isSignedIn, closedBy: withdrawal.closedBy })

/** From the first statement of the request: adding an item later gives the shop no more time. */
const payBackDay = (order: OrderDocument): string | null => {
  if (!hasWithdrawalToPayBack(order)) return null
  // Two servers may write in another order than they received, so the first in the list is not always the oldest.
  const day = new Date(Math.min(...withdrawalRequestOf(order).map(({ statedAt }) => statedAt.getTime())))
  day.setUTCDate(day.getUTCDate() + WITHDRAWAL_PAYBACK_DAYS)
  return day.toISOString()
}

export const toOrderSummaryDTO = (order: OrderDocument): OrderSummaryDTO => ({
  id: order._id.toHexString(),
  number: order.number,
  status: order.status,
  total: order.totals.total,
  currency: order.currency,
  itemCount: order.lines.reduce((sum, line) => sum + line.quantity, 0),
  createdAt: order.createdAt.toISOString(),
})

export const toAdminOrderSummaryDTO = (order: OrderDocument): AdminOrderSummaryDTO => ({
  ...toOrderSummaryDTO(order), customerName: order.customer.name, customerEmail: order.customer.email, isDisputed: isDisputed(order),
  hasWithdrawalToPayBack: hasWithdrawalToPayBack(order), isTest: isTestOrder(order), personalDataRemovedAt: removalDate(order),
})

export const toOrderDTO = (order: OrderDocument): OrderDTO => ({
  ...toOrderSummaryDTO(order),
  lines: order.lines.map((line) => ({ ...line, productId: line.productId.toHexString(), imageId: line.imageId?.toHexString() ?? null })),
  totals: order.totals,
  taxPercent: order.taxPercent,
  shippingAddress: order.shippingAddress,
  // Missing in the same orders as `paidWith` below.
  policies: order.policies ?? null,
  reservedUntil: toText(order.reservedUntil),
  isPaymentProcessing: order.isPaymentProcessing,
  paymentError: order.paymentError,
  paidAt: toText(order.paidAt),
  // Missing in an order that the version before made after the migration, while both ran.
  paidWith: order.paidWith ?? null,
  isToBeShipped: isToBeShipped(order),
  shipment: order.shipment && { ...order.shipment, shippedAt: order.shipment.shippedAt.toISOString() },
  deliveredAt: toText(order.deliveredAt),
  cancelledAt: toText(order.cancelledAt),
  cancelReason: order.cancelReason,
  refundedAmount: order.refundedAmount,
  moneyBack: toMoneyBack(order),
  // Missing in the same orders as `paidWith` above.
  withdrawal: (order.withdrawals ?? []).map(toWithdrawalDTO).at(-1) ?? null,
})

export const toAdminOrderDTO = (order: OrderDocument): AdminOrderDTO => ({
  ...toOrderDTO(order),
  customer: { ...order.customer, id: order.customer.id.toHexString() },
  refunds: toRefundDTOs(order),
  refundable: refundableOf(order),
  isRestocked: order.isRestocked,
  isDisputed: isDisputed(order),
  disputes: order.disputes.map(toDisputeDTO),
  paymentIntentId: order.paymentIntentId,
  isTest: isTestOrder(order),
  personalDataRemovedAt: removalDate(order),
  withdrawals: (order.withdrawals ?? []).map(toAdminWithdrawalDTO),
  payBackBy: payBackDay(order),
  events: order.events.map((event) => ({ ...event, at: event.at.toISOString() })),
})
