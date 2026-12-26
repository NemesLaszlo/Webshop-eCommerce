import { formatMoney, type OrderDTO } from '@webshop/shared'
import { Ban, ShoppingBag } from 'lucide-react'
import { STATUS_NAMES } from '../lib/format.ts'
import { STATUS_LOOKS, type Look } from '../ui/tones.ts'
import { CANCEL_TEXTS } from './cancelReasons.ts'

export interface OrderStep {
  name: string
  look: Look
  /** When it happened. */
  at?: string | null
  /** What stands there without a date. */
  note?: string
  isDone: boolean
}

const PATH = ['pendingPayment', 'paid', 'shipped', 'delivered'] as const

/**
 * The way of an order, with what is still to come. An order that came to its end earlier has only the steps that it really made, and
 * then what ended it.
 */
export function toSteps(order: OrderDTO): OrderStep[] {
  const { status, moneyBack, cancelReason } = order
  const dates = { pendingPayment: order.createdAt, paid: order.paidAt, shipped: order.shipment?.shippedAt, delivered: order.deliveredAt }
  const steps = PATH.map((step, i): OrderStep => ({
    ...(step === 'pendingPayment' ? { name: 'Ordered', look: { tone: 'amber', icon: ShoppingBag } } : { name: STATUS_NAMES[step], look: STATUS_LOOKS[step] }),
    at: dates[step] ?? null,
    isDone: Boolean(dates[step]) || PATH.findIndex((one) => one === status) >= i,
  }))
  const done = steps.filter(({ isDone }) => isDone)
  if (status === 'cancelled') {
    return [...done, { name: cancelReason ? CANCEL_TEXTS[cancelReason].short : STATUS_NAMES.cancelled, look: STATUS_LOOKS.cancelled, at: order.cancelledAt, isDone: true }]
  }
  // The shop knows how much went back, but not a single day for it: it can be several refunds.
  if (status === 'refunded') return [...done, { name: STATUS_NAMES.refunded, look: STATUS_LOOKS.refunded, note: formatMoney(moneyBack.paid, order.currency), isDone: true }]
  if (status === 'paid' && !order.isToBeShipped) return [...done, { name: 'Not shipped', look: { tone: 'gray', icon: Ban }, isDone: true }]
  return steps.map((step, i) => (i === done.length ? { ...step, note: 'Next' } : step))
}
