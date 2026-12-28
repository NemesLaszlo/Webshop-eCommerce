import { isDeepStrictEqual } from 'node:util'
import type { OrderEventType } from '@webshop/shared'
import type { ObjectId } from 'mongodb'
import type Stripe from 'stripe'
import { AppError, Errors } from '../../errors.ts'
import type { Logger } from '../../log.ts'
import type { OrderDispute, OrderDocument } from '../../models/orders/order.document.ts'
import { addEvent, type OrderStore } from '../orders/order.store.ts'
import { disputeStateOf, isOpenState, settleMoney, stateOfStatus } from './orderMoney.ts'
import { UnsettledError, type StripeGateway } from './stripe.gateway.ts'

/** Mostly it takes two: one that writes, and one that finds nothing new. */
const MAX_ROUNDS = 3

/**
 * Keeps the disputes of an order as Stripe has them. What they mean for the money is in `orderMoney.ts`. Stripe can change a dispute at any
 * time, also one that is over, as after an appeal. So there is no rule about what may follow what: what Stripe says now is right.
 */
export class DisputeService {
  private readonly store: OrderStore
  private readonly gateway: StripeGateway
  private readonly log: Logger

  constructor(store: OrderStore, gateway: StripeGateway, log: Logger) {
    this.store = store
    this.gateway = gateway
    this.log = log
  }

  async read(disputeId: string): Promise<Stripe.Dispute> {
    const dispute = await this.gateway.getDispute(disputeId)
    // As with a payment: the secret of the webhook and the key are from different accounts.
    if (!dispute) throw Errors.paymentUnavailable(`Stripe reported the dispute ${disputeId}, but does not know it`)
    return dispute
  }

  /** Reads the dispute and writes it down, again and again until there is nothing new. */
  async apply(orderId: ObjectId, disputeId: string): Promise<void> {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      // Before the question to Stripe: whoever writes after this moment can know more than the answer.
      const seen = (await this.store.get(orderId)).disputes.find(({ id }) => id === disputeId)
      if (await this.write(orderId, seen, await this.read(disputeId))) return
    }
    // The webhook gets the event again from Stripe, and the catch-up reads it again in its next run.
    throw Errors.paymentUnavailable(new UnsettledError(`The dispute ${disputeId} changed each time it was read`))
  }

  /** For a decision that cannot wait for the reports of Stripe. */
  async applyAll(orderId: ObjectId, paymentIntentId: string): Promise<void> {
    for (const { id } of await this.gateway.listDisputes(paymentIntentId)) await this.apply(orderId, id)
  }

  /**
   * The report that a dispute ended can get lost, and then nothing else would end it here. Without an answer of Stripe, the stored one stays, as
   * for an order of the other mode, which Stripe does not know with these keys.
   */
  async refreshOpen(order: OrderDocument): Promise<void> {
    const { _id: orderId, paymentIntentId, disputes } = order
    if (!paymentIntentId || this.gateway.isOfOtherMode(order) || !disputes.some(({ isOpen }) => isOpen)) return
    try {
      await this.applyAll(orderId, paymentIntentId)
    } catch (error) {
      if (!(error instanceof AppError)) throw error
      this.log.warn({ err: error, orderId }, 'The disputes of an order could not be read from Stripe')
    }
  }

  /** Returns whether the order knew all of it already. */
  private async write(orderId: ObjectId, seen: OrderDispute | undefined, dispute: Stripe.Dispute): Promise<boolean> {
    let isKnown = false
    await this.store.change(orderId, (order) => {
      const entry = toEntry(dispute)
      const index = order.disputes.findIndex(({ id }) => id === entry.id)
      const stored = order.disputes[index]
      isKnown = isDeepStrictEqual(stored, entry)
      // In the second case, another report was written since Stripe was asked, and this answer may be the older one.
      if (isKnown || !isDeepStrictEqual(stored, seen)) return false
      if (stored) order.disputes[index] = entry
      else order.disputes.push(entry)
      const news = newsOf(stored, entry, dispute.reason)
      if (news) addEvent(order, news.type, null, news.note)
      settleMoney(order)
    })
    return isKnown
  }
}

/** `due_by` is in seconds, and 0 or null when the bank takes no answer. */
const toEntry = ({ id, status, amount, currency, evidence_details: { due_by: dueBy }, is_charge_refundable: isRefundable }: Stripe.Dispute): Required<OrderDispute> => ({
  id, isOpen: isOpenState(stateOfStatus(status)), status, amount, currency, dueBy: dueBy ? new Date(dueBy * 1_000) : null, isRefundable,
})

/** What the history of the order says about a change, or null when only a detail is new, such as the date. */
function newsOf(before: OrderDispute | undefined, now: Required<OrderDispute>, reason: string): { type: OrderEventType; note: string } | null {
  if (now.isOpen) {
    if (!before) return { type: 'disputeOpened', note: reason }
    // The bank only asked, and now it wants the money.
    const isEscalated = disputeStateOf(before) === 'inquiry' && disputeStateOf(now) === 'open'
    return before.isOpen && !isEscalated ? null : { type: 'disputeOpened', note: now.status }
  }
  // The version before did not store how a dispute ended, but wrote it into the history.
  const hasOtherResult = before?.status !== undefined && before.status !== now.status
  return !before || before.isOpen || hasOtherResult ? { type: 'disputeClosed', note: now.status } : null
}
