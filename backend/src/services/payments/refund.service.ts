import { formatMoney, isRefundable, NOT_CHECKED_AT_STRIPE, type RefundOrderDTO, type RefundStatus, type SettleRefundDTO } from '@webshop/shared'
import type { ClientSession, ObjectId } from 'mongodb'
import type Stripe from 'stripe'
import type { Database } from '../../database/database.ts'
import { AppError, Errors } from '../../errors.ts'
import type { Logger } from '../../log.ts'
import type { OrderDocument, OrderRefund } from '../../models/orders/order.document.ts'
import type { AlertService } from '../mail/alert.service.ts'
import type { MailService } from '../mail/mail.service.ts'
import type { MailTemplates } from '../mail/templates.ts'
import { addEvent, openWithdrawalOf, type OrderStore } from '../orders/order.store.ts'
import type { DisputeService } from './dispute.service.ts'
import { countFailedRefund, countRefund, fitsPayment, isBlocked, owedOf, refundableOf, restOf, settleMoney } from './orderMoney.ts'
import { idOf, StripeRefusal, type StripeGateway } from './stripe.gateway.ts'

/** The reasons that the shop writes itself. Every other one was typed by an admin. */
export const SHOP_REASONS = {
  latePayment: 'The payment arrived after the order was canceled.',
  dashboard: 'Made in the Stripe Dashboard',
  unchecked: NOT_CHECKED_AT_STRIPE,
}

/** Mostly it takes one. */
const MAX_ROUNDS = 3

const STATUSES: Partial<Record<string, RefundStatus>> = { succeeded: 'succeeded', failed: 'failed', canceled: 'failed' }
/** What Stripe's word means for the shop. Every other one, also one that Stripe adds later, is on its way. */
const statusOf = ({ status }: Stripe.Refund): RefundStatus => STATUSES[status ?? ''] ?? 'pending'

/**
 * Pays money back. A refund is written down first and sent to Stripe afterwards, with its own id as the idempotency key. Whatever
 * goes wrong in between, the job finishes it later, and it is never paid twice.
 */
export class RefundService {
  private readonly database: Database
  private readonly store: OrderStore
  private readonly gateway: StripeGateway
  private readonly disputes: DisputeService
  private readonly alerts: AlertService
  private readonly mails: MailService
  private readonly templates: MailTemplates
  private readonly log: Logger

  constructor(services: {
    database: Database
    store: OrderStore
    gateway: StripeGateway
    disputes: DisputeService
    alerts: AlertService
    mails: MailService
    templates: MailTemplates
    log: Logger
  }) {
    this.database = services.database
    this.store = services.store
    this.gateway = services.gateway
    this.disputes = services.disputes
    this.alerts = services.alerts
    this.mails = services.mails
    this.templates = services.templates
    this.log = services.log
  }

  async refund(orderId: ObjectId, input: RefundOrderDTO, by: string): Promise<OrderDocument> {
    const before = await this.store.get(orderId)
    if (isBlocked(before)) await this.disputes.refreshOpen(before)
    const order = await this.store.change(orderId, async (order, session) => {
      // The same request again, for example after the connection was lost.
      if (order.refunds.some((refund) => refund.id === input.refundId)) return false
      this.checkMode(order)
      if (!isRefundable(order)) throw Errors.orderWrongStatus()
      // As with the orders of the demo data. The refund could never be sent.
      if (!order.paymentIntentId) throw Errors.orderWrongStatus('This order has no payment at Stripe.')
      if (isBlocked(order)) throw Errors.refundDisputed()
      if (input.amount > refundableOf(order)) throw Errors.refundTooHigh()
      // The goods that the customer keeps would be back in the stock too, and an order that is back in the stock can never be shipped.
      if (input.restock && openWithdrawalOf(order)?.productIds) {
        throw Errors.orderWrongStatus('The customer withdrew from a part of this order, so not all items go back into stock. Add them under Products.')
      }
      this.addRefund(order, input.refundId, input.amount, input.reason, by)
      if (input.restock && !order.isRestocked) {
        await this.store.returnStock(order.lines, session)
        order.isRestocked = true
      }
    })
    return this.send(order, input.refundId)
  }

  /**
   * Writes down that an admin pays owed money back another way, for example because the card of the customer is closed. From then on the amount
   * counts as paid back, so Stripe is never asked for it again. An event about a dispute or about a refund from the Dashboard may be late, so
   * both are read from Stripe first. Only when the payment is in another Stripe account, that is not possible, and the history says so.
   */
  async recordOutside(orderId: ObjectId, input: SettleRefundDTO, by: string): Promise<OrderDocument> {
    const isRecorded = (order: OrderDocument) => order.refunds.some(({ id }) => id === input.refundId)
    const before = await this.store.get(orderId)
    if (isRecorded(before)) return before
    this.checkMode(before)
    const isUnchecked = before.paymentIntentId !== null && !await this.gateway.knowsIntent(before.paymentIntentId, before.isLive === false)
    if (before.paymentIntentId && !isUnchecked) {
      await this.disputes.applyAll(orderId, before.paymentIntentId)
      for (const refund of await this.gateway.listRefunds(before.paymentIntentId)) await this.apply(orderId, ourIdOf(refund), refund)
    }
    return this.store.change(orderId, async (order, session) => {
      // The same request again, for example after the connection was lost.
      if (isRecorded(order)) return false
      const owed = owedOf(order)
      if (owed === 0) throw Errors.orderWrongStatus('Nothing of this order is owed to the customer.')
      if (isBlocked(order)) throw Errors.refundDisputed()
      // Such as a refund that failed here and succeeded at Stripe. The admin decided without knowing it. The page shows it now, and whoever has
      // looked at the payment can send this again.
      if (countFailures(order) > countFailures(before)) {
        throw Errors.orderWrongStatus('Stripe has news about a refund of this order. Read the history below before you pay anything back.')
      }
      if (input.amount > owed) throw Errors.refundTooHigh()
      const { refundId: id, amount, reason } = input
      order.refunds.push({ id, stripeRefundId: null, amount, status: 'succeeded', reason, createdAt: new Date(), isOutsideStripe: true })
      countRefund(order, amount)
      if (isUnchecked) addEvent(order, 'refundRequested', null, SHOP_REASONS.unchecked)
      addEvent(order, 'refundSucceeded', by, reason)
      settleMoney(order)
      // As below: the address may be gone.
      if (order.customer.email) await this.mails.queue(order.customer.email, this.templates.orderRefundedOutside(order, amount), session)
    })
  }

  /**
   * The money for an order that was cancelled goes back, except for what somebody already paid back in the Stripe Dashboard and what the bank
   * took. An open dispute does not stop it: Stripe refuses then, and the amount is owed. Otherwise nothing would start it after the dispute is won.
   */
  async refundLatePayment(orderId: ObjectId): Promise<OrderDocument> {
    const refundId = `late-${orderId.toHexString()}`
    const order = await this.store.change(orderId, async (order, session) => {
      const rest = restOf(order)
      if (rest === 0 || order.refunds.some((refund) => refund.id === refundId)) return false
      this.addRefund(order, refundId, rest, SHOP_REASONS.latePayment, null)
      await this.alerts.aboutOrder('latePayment', order, rest, session)
    })
    return this.send(order, refundId)
  }

  /** What Stripe reports about a refund, also about one that somebody made in the Stripe Dashboard. */
  async applyReport(stripeRefundId: string): Promise<void> {
    const refund = await this.gateway.getRefund(stripeRefundId)
    // As with a payment: the secret of the webhook and the key are from different accounts.
    if (!refund) throw Errors.paymentUnavailable(`Stripe reported the refund ${stripeRefundId}, but does not know it`)
    const intentId = idOf(refund.payment_intent)
    const order = intentId ? await this.database.orders.findOne({ paymentIntentId: intentId }) : null
    if (!order) return
    await this.apply(order._id, ourIdOf(refund), refund)
  }

  /**
   * Finishes refunds that did not get to Stripe, and asks about those that are still on their way. Those of the other mode wait until its keys are
   * back: Stripe would say that it does not know them, and each of them would fail and be owed.
   */
  async finishPending(): Promise<void> {
    const orders = await this.database.orders.find({ 'refunds.status': 'pending', isLive: { $ne: !this.gateway.isLive } }).toArray()
    for (const order of orders) {
      for (const refund of order.refunds.filter(({ status }) => status === 'pending')) {
        try {
          if (refund.stripeRefundId) await this.check(order._id, refund.id, refund.stripeRefundId)
          else await this.send(order, refund.id)
        } catch (error) {
          this.log.error({ err: error, orderId: order._id, refundId: refund.id }, 'A refund could not be finished and is tried again')
        }
      }
    }
  }

  private async check(orderId: ObjectId, refundId: string, stripeRefundId: string): Promise<void> {
    const refund = await this.gateway.getRefund(stripeRefundId)
    if (refund) {
      await this.apply(orderId, refundId, refund)
      return
    }
    // Asking again would never help. As a failed one it is logged once, and an admin sees that the money may still be owed.
    await this.fail(orderId, refundId, null, 'Stripe does not know the refund.')
    this.log.error({ orderId, refundId, stripeRefundId }, 'Stripe does not know a refund. Do the keys belong to another account?')
  }

  /** Only the keys of the other mode can pay it back. With these, the refund would fail and look as if the shop owed the money. */
  private checkMode(order: OrderDocument): void {
    if (!this.gateway.isOfOtherMode(order)) return
    throw Errors.orderWrongStatus(this.gateway.isLive
      ? 'This is a test order, and the shop runs with live keys now. No real money was paid, so there is nothing to pay back.'
      : 'This order was paid with real money, and the shop runs with test keys now. Pay it back when the live keys are in place again.')
  }

  private addRefund(order: OrderDocument, id: string, amount: number, reason: string, by: string | null): void {
    order.refunds.push({ id, stripeRefundId: null, amount, status: 'pending', reason, createdAt: new Date() })
    countRefund(order, amount)
    addEvent(order, 'refundRequested', by, reason)
    settleMoney(order)
  }

  private async send(order: OrderDocument, refundId: string): Promise<OrderDocument> {
    const refund = order.refunds.find(({ id }) => id === refundId)
    if (!refund || refund.status !== 'pending' || refund.stripeRefundId || !order.paymentIntentId || this.gateway.isOfOtherMode(order)) return order
    try {
      const answer = await this.sendOnce(order.paymentIntentId, refund)
      if (!(answer instanceof StripeRefusal)) return await this.apply(order._id, refundId, answer)
      this.log.error({ err: answer, orderId: order._id, refundId }, 'Stripe refused a refund')
      return await this.fail(order._id, refundId, null, answer.message)
    } catch (error) {
      if (error instanceof AppError) {
        // It stays pending, and the job tries it again.
        this.log.warn({ err: error, orderId: order._id, refundId }, 'A refund could not be sent to Stripe yet')
        return order
      }
      throw error
    }
  }

  private async sendOnce(paymentIntentId: string, { id, amount }: OrderRefund): Promise<Stripe.Refund | StripeRefusal> {
    try {
      // An earlier try may have reached Stripe without us hearing the answer, longer ago than the idempotency key lives.
      return await this.gateway.findRefund(paymentIntentId, id) ?? await this.gateway.createRefund(paymentIntentId, id, amount)
    } catch (error) {
      if (error instanceof StripeRefusal) return error
      throw error
    }
  }

  private async apply(orderId: ObjectId, refundId: string, report: Stripe.Refund): Promise<OrderDocument> {
    const status = statusOf(report)
    const order = status === 'failed'
      ? await this.fail(orderId, refundId, report, report.failure_reason ?? '')
      : await this.store.change(orderId, (order, session) => this.write(order, session, refundId, status, report))
    const refund = order.refunds.find(({ id }) => id === refundId)
    const isContradiction = refund?.status === 'failed' && status !== 'failed'
    return isContradiction || refund?.isSucceededAtStripe ? this.checkFailed(orderId, refundId, report.id) : order
  }

  /**
   * A refund that failed makes room for one of the Dashboard that did not fit before, and nobody reports that one again. So the refunds are read
   * from Stripe, and both are written in one change. They are read first: when Stripe does not answer, the refund stays as it was, and whoever
   * started this repeats it, which is the job for a refund that is pending, and Stripe for a report.
   */
  private async fail(orderId: ObjectId, refundId: string, report: Stripe.Refund | null, note: string): Promise<OrderDocument> {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const before = await this.store.get(orderId)
      const refund = before.refunds.find(({ id }) => id === refundId)
      if (!refund || refund.status === 'failed') return before
      const reports = before.paymentIntentId ? await this.gateway.listRefunds(before.paymentIntentId) : []
      let isOutdated = false
      const order = await this.store.change(orderId, async (order, session) => {
        // Since the question to Stripe, another report can have found no room. The answer may not have it yet.
        isOutdated = countFailures(order) > countFailures(before)
        if (isOutdated || await this.write(order, session, refundId, 'failed', report, note) === false) return false
        for (const other of reports) {
          // The others that the order knows already have reports of their own.
          if (order.refunds.every(({ id }) => id !== ourIdOf(other))) await this.write(order, session, ourIdOf(other), statusOf(other), other)
        }
      })
      if (!isOutdated) return order
    }
    throw Errors.paymentUnavailable(`The order changed each time the refund ${refundId} was about to fail`)
  }

  /**
   * A refund that failed here stays failed, because at Stripe a failed one never succeeds later. When Stripe says that it did not fail, the shop
   * was wrong, for example with the keys of another account. A person has to look at it, so it is only marked. The report itself can be an old
   * answer from before the refund failed, so Stripe is asked again.
   */
  private async checkFailed(orderId: ObjectId, refundId: string, stripeRefundId: string): Promise<OrderDocument> {
    const latest = await this.gateway.getRefund(stripeRefundId)
    // Stripe knew it a moment ago. With no clear answer, the mark stays as it is.
    if (!latest) return this.store.get(orderId)
    const status = statusOf(latest)
    // One that is still on its way can succeed at any moment.
    const isSucceededAtStripe = status !== 'failed'
    return this.store.change(orderId, async (order, session) => {
      const refund = order.refunds.find(({ id }) => id === refundId)
      if (refund?.status !== 'failed' || (refund.isSucceededAtStripe ?? false) === isSucceededAtStripe) return false
      refund.isSucceededAtStripe = isSucceededAtStripe
      if (isSucceededAtStripe) {
        const amount = formatMoney(latest.amount, order.currency)
        const state = status === 'succeeded' ? 'had succeeded' : 'was still on its way'
        const isNews = addEventOnce(order, `Stripe said that the refund ${latest.id} of ${amount} ${state}. Look at the payment before you pay anything back.`)
        if (isNews) await this.alerts.aboutOrder('refundMismatch', order, latest.amount, session)
      }
    })
  }

  /** The part of a change that writes down what became of one refund. Returns false when that is nothing new, for `OrderStore.change`. */
  private async write(
    order: OrderDocument, session: ClientSession, refundId: string, status: RefundStatus, report: Stripe.Refund | null, note = '',
  ): Promise<void | false> {
    let refund = order.refunds.find(({ id }) => id === refundId)
    const isNew = !refund
    if (!refund) {
      if (!report || status === 'failed') return false
      // An error would only make Stripe send the same report for days.
      if (!fitsPayment(order, report.amount)) {
        const amount = formatMoney(report.amount, order.currency)
        const isNews = addEventOnce(order, `Stripe reported the refund ${report.id} of ${amount}. It was more than what was left of this order then, so it was not counted.`)
        if (!isNews) return false
        await this.alerts.aboutOrder('refundMismatch', order, report.amount, session)
        return
      }
      refund = this.addForeignRefund(order, refundId, report)
    }
    if (!isNew && refund.status === status && refund.stripeRefundId === (report?.id ?? null)) return false
    // Reports can arrive in the wrong order. Only a failure can follow a success, when the bank sends the money back.
    if (refund.status === 'failed' || (refund.status === 'succeeded' && status === 'pending')) return false

    const hadSucceeded = refund.status === 'succeeded'
    refund.stripeRefundId = report?.id ?? refund.stripeRefundId
    refund.status = status
    if (status === 'succeeded' && !hadSucceeded) {
      addEvent(order, 'refundSucceeded')
      // An old order can be paid back after its address was removed.
      if (order.customer.email) await this.mails.queue(order.customer.email, this.templates.orderRefunded(order, refund.amount), session)
    }
    if (status === 'failed') {
      countFailedRefund(order, refund.amount)
      addEvent(order, 'refundFailed', null, note)
      await this.alerts.aboutOrder('refundFailed', order, refund.amount, session)
    }
    const wasUnpaid = order.status === 'pendingPayment'
    settleMoney(order)
    if (wasUnpaid && order.status === 'refunded') {
      // The report of the refund was faster than the one of the payment. That one changes nothing any more, so the order ends here.
      order.reservedUntil = null
      order.isPaymentProcessing = false
      order.isRestocked = true
      await this.store.returnStock(order.lines, session)
    }
  }

  private addForeignRefund(order: OrderDocument, id: string, report: Stripe.Refund): OrderRefund {
    const refund: OrderRefund = { id, stripeRefundId: report.id, amount: report.amount, status: 'pending', reason: SHOP_REASONS.dashboard, createdAt: new Date() }
    order.refunds.push(refund)
    countRefund(order, refund.amount)
    addEvent(order, 'refundRequested', null, refund.reason)
    return refund
  }
}

/** The id that the shop gave the refund, or Stripe's own for one that somebody made in the Dashboard. */
const ourIdOf = (refund: Stripe.Refund): string => refund.metadata?.refundId ?? refund.id

const countFailures = ({ events }: OrderDocument): number => events.filter(({ type }) => type === 'refundFailed').length

/** Stripe repeats its reports, but the history says it once. The note names the refund. Returns false when it is there already. */
function addEventOnce(order: OrderDocument, note: string): boolean {
  if (order.events.some((event) => event.note === note)) return false
  addEvent(order, 'refundFailed', null, note)
  return true
}
