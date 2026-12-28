import type { DisputeState } from '@webshop/shared'
import type { OrderDispute, OrderDocument, OrderRefund } from '../../models/orders/order.document.ts'

/**
 * Everything that is decided about the money of an order after it was paid: what went back, what the bank took, what is owed, and what can
 * still be paid back. Nothing else adds up or compares these amounts. Refunds and disputes are only written down, then `settleMoney`
 * calculates again from all of them, so it does not matter in which order Stripe reports them. A refund that does not fit is not written down.
 * When another one fails and makes room for it, `RefundService` reads it from Stripe again.
 */

/** A status that is not here, also one that Stripe adds later, is open: a mark too many is better than one that is missing. */
const STATES: Partial<Record<string, DisputeState>> = {
  warning_needs_response: 'inquiry',
  warning_under_review: 'inquiry',
  warning_closed: 'closed',
  won: 'won',
  lost: 'lost',
  // Stripe paid the customer before it became a dispute, so the money is gone too.
  prevented: 'lost',
}

export const isOpenState = (state: DisputeState): boolean => state === 'inquiry' || state === 'open'

export const stateOfStatus = (status: string): DisputeState => STATES[status] ?? 'open'

/**
 * The version before stores only whether a dispute is open. It can also close an entry of this version without changing its status, while both
 * run. How such a dispute ended is not known until the next report.
 */
export function disputeStateOf({ status, isOpen }: OrderDispute): DisputeState {
  const state = status === undefined ? 'open' : stateOfStatus(status)
  return !isOpen && isOpenState(state) ? 'closed' : state
}

/** Whether a dispute is open that lets nothing be paid back. An entry of the version before does not say it, so it does. */
export const isBlocked = ({ disputes }: OrderDocument): boolean =>
  disputes.some((dispute) => isOpenState(disputeStateOf(dispute)) && !dispute.isRefundable)

export const sumOfRefunds = ({ refunds }: OrderDocument, isWanted: (refund: OrderRefund) => boolean): number =>
  refunds.reduce((sum, refund) => (isWanted(refund) ? sum + refund.amount : sum), 0)

/**
 * What the bank took, but never more than what the refunds left of the payment. It is calculated each time and not taken from `lostAmount`: the
 * version before changes refunds without it. The stored one is for the queries, which cannot do this.
 */
export function lostAmountOf(order: OrderDocument): number {
  const lost = order.disputes.reduce((sum, dispute) => sum + lostOf(dispute, order), 0)
  return Math.min(lost, order.totals.total - order.refundedAmount)
}

/** What was paid and is neither back, nor on its way back, nor taken by the bank. */
export const restOf = (order: OrderDocument): number => order.totals.total - order.refundedAmount - lostAmountOf(order)

/** Nobody owes what the bank took. The stored `owedAmount` stays, because it is owed again when the bank decides for the shop later. */
export const owedOf = (order: OrderDocument): number => Math.min(order.owedAmount, restOf(order))

/** What Stripe can pay back now. */
export const refundableOf = (order: OrderDocument): number => (isBlocked(order) ? 0 : restOf(order))

/** False when the whole amount went back, is on its way, is owed or was taken by the bank. `KEEPS_MONEY` is the same rule for a query. */
export const keepsMoney = (order: OrderDocument): boolean => owedOf(order) < restOf(order)

/**
 * The ids of the refunds that failed here but not at Stripe, and that still have to be looked at. What an admin records as paid back another way
 * settles the oldest ones first. A new refund at Stripe settles none: it can have repeated another one, and a warning too many is better than money
 * that goes back twice.
 */
export function contradictedRefundsOf({ refunds }: OrderDocument): Set<string> {
  const amounts = new Map<string, number>()
  for (const { id, amount, status, isSucceededAtStripe, isOutsideStripe } of refunds) {
    if (status === 'failed' && isSucceededAtStripe) amounts.set(id, amount)
    let recorded = isOutsideStripe ? amount : 0
    for (const [contradictedId, left] of amounts) {
      const settled = Math.min(left, recorded)
      recorded -= settled
      amounts.set(contradictedId, left - settled)
    }
  }
  return new Set([...amounts].flatMap(([id, left]) => (left > 0 ? [id] : [])))
}

/** The same as `restOf`, for the database, with 0 for a `lostAmount` that is missing. */
export const REST = { $subtract: ['$totals.total', { $add: ['$refundedAmount', { $ifNull: ['$lostAmount', 0] }] }] }
/** Is something owed that the bank did not take? Only together with `owedAmount` above zero. */
export const HAS_REST = { $gt: [REST, 0] }
export const KEEPS_MONEY = { $lt: ['$owedAmount', REST] }

/**
 * Whether a refund that Stripe reports can be a part of this payment. What the bank took does not count: it is calculated after the refunds and
 * makes room, or the order would depend on which of the two was reported first.
 */
export const fitsPayment = (order: OrderDocument, amount: number): boolean => order.refundedAmount + amount <= order.totals.total

/** Nobody says whether a refund repeats one that failed. So what is still owed is paid first, and it is owed again when this one fails too. */
export function countRefund(order: OrderDocument, amount: number): void {
  order.refundedAmount += amount
  order.owedAmount = Math.max(0, order.owedAmount - amount)
}

/** A refund that was counted failed, so its amount is owed. */
export function countFailedRefund(order: OrderDocument, amount: number): void {
  order.refundedAmount -= amount
  order.owedAmount += amount
}

/**
 * Writes down what the bank took, and whether anything is left. Call it at the end of every change of refunds or disputes, and when an order
 * becomes paid. When the bank sends money back, the order is again what it was.
 */
export function settleMoney(order: OrderDocument): void {
  const { total } = order.totals
  order.lostAmount = lostAmountOf(order)
  if (order.status === 'cancelled') return
  const paidBack = sumOfRefunds(order, ({ status }) => status === 'succeeded')
  // Only refunds can end an order that still waits for its payment. A bank takes nothing back that did not arrive, so the payment is reported soon.
  const gone = order.status === 'pendingPayment' ? paidBack : paidBack + order.lostAmount
  if (gone === total) order.status = 'refunded'
  else if (order.status === 'refunded') order.status = order.deliveredAt ? 'delivered' : order.shipment ? 'shipped' : 'paid'
}

/** Nobody can say how much of the payment an amount in another currency is, so it counts as all of it. */
function lostOf(dispute: OrderDispute, { totals, currency }: OrderDocument): number {
  if (disputeStateOf(dispute) !== 'lost') return 0
  return dispute.currency === currency ? dispute.amount ?? totals.total : totals.total
}
