import type { AdminOrderDTO, AdminOrderSummaryDTO, OrderDTO, OrderSummaryDTO, RefundStatus } from '@webshop/shared'
import type { OrderDocument } from '../database/documents.ts'
import { isToBeShipped } from './order.store.ts'

const toText = (date: Date | null): string | null => date && date.toISOString()

const sumOfRefunds = (order: OrderDocument, wanted: RefundStatus): number =>
  order.refunds.reduce((sum, { status, amount }) => (status === wanted ? sum + amount : sum), 0)

/** Missing in the same orders as `paidWith` below. */
const removalDate = (order: OrderDocument): string | null => toText(order.personalDataRemovedAt ?? null)

const isDisputed = (order: OrderDocument): boolean => order.disputes.some(({ isOpen }) => isOpen)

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
  personalDataRemovedAt: removalDate(order),
})

export const toOrderDTO = (order: OrderDocument): OrderDTO => ({
  ...toOrderSummaryDTO(order),
  lines: order.lines.map((line) => ({ ...line, productId: line.productId.toHexString(), imageId: line.imageId?.toHexString() ?? null })),
  totals: order.totals,
  taxPercent: order.taxPercent,
  shippingAddress: order.shippingAddress,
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
  moneyBack: { paid: sumOfRefunds(order, 'succeeded'), pending: sumOfRefunds(order, 'pending'), owed: order.owedAmount },
})

export const toAdminOrderDTO = (order: OrderDocument): AdminOrderDTO => ({
  ...toOrderDTO(order),
  customer: { ...order.customer, id: order.customer.id.toHexString() },
  refunds: order.refunds.map((refund) => ({ ...refund, createdAt: refund.createdAt.toISOString() })),
  isRestocked: order.isRestocked,
  isDisputed: isDisputed(order),
  paymentIntentId: order.paymentIntentId,
  personalDataRemovedAt: removalDate(order),
  events: order.events.map((event) => ({ ...event, at: event.at.toISOString() })),
})
