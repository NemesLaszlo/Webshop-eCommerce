import type { RefundOrderDTO, RefundStatus } from '@webshop/shared'
import type { ObjectId } from 'mongodb'
import type Stripe from 'stripe'
import type { Database } from '../database/database.ts'
import type { OrderDocument, OrderRefund } from '../database/documents.ts'
import { AppError, Errors } from '../errors.ts'
import type { Logger } from '../log.ts'
import type { MailService } from '../mail/mail.service.ts'
import type { MailTemplates } from '../mail/templates.ts'
import { addEvent, type OrderStore } from './order.store.ts'
import { StripeRefusal, type StripeGateway } from './stripe.gateway.ts'

/** A cancelled order has a refund when its money came too late. If that refund failed, an admin can try it again. */
const isRefundable = ({ status, refunds }: OrderDocument): boolean =>
  ['paid', 'shipped', 'delivered'].includes(status) || (status === 'cancelled' && refunds.length > 0)

/**
 * Pays money back. A refund is written down first and sent to Stripe afterwards, with its own id as the idempotency key. Whatever
 * goes wrong in between, the job finishes it later, and it is never paid twice.
 */
export class RefundService {
  private readonly database: Database
  private readonly store: OrderStore
  private readonly gateway: StripeGateway
  private readonly mails: MailService
  private readonly templates: MailTemplates
  private readonly log: Logger

  constructor(services: { database: Database; store: OrderStore; gateway: StripeGateway; mails: MailService; templates: MailTemplates; log: Logger }) {
    this.database = services.database
    this.store = services.store
    this.gateway = services.gateway
    this.mails = services.mails
    this.templates = services.templates
    this.log = services.log
  }

  async refund(orderId: ObjectId, input: RefundOrderDTO, by: string): Promise<OrderDocument> {
    const order = await this.store.change(orderId, async (order, session) => {
      // The same request again, for example after the connection was lost.
      if (order.refunds.some((refund) => refund.id === input.refundId)) return false
      if (!isRefundable(order)) throw Errors.orderWrongStatus()
      // As with the orders of the demo data. The refund could never be sent.
      if (!order.paymentIntentId) throw Errors.orderWrongStatus('This order has no payment at Stripe.')
      if (input.amount > order.totals.total - order.refundedAmount) throw Errors.refundTooHigh()
      this.addRefund(order, input.refundId, input.amount, input.reason, by)
      if (input.restock && !order.isRestocked) {
        await this.store.returnStock(order.lines, session)
        order.isRestocked = true
      }
    })
    return this.send(order, input.refundId)
  }

  /** The money for an order that was cancelled goes back, except for what somebody already paid back in the Stripe Dashboard. */
  async refundLatePayment(orderId: ObjectId): Promise<OrderDocument> {
    const refundId = `late-${orderId.toHexString()}`
    const order = await this.store.change(orderId, (order) => {
      const rest = order.totals.total - order.refundedAmount
      if (rest === 0 || order.refunds.some((refund) => refund.id === refundId)) return false
      this.addRefund(order, refundId, rest, 'The payment arrived after the order was cancelled.', null)
    })
    return this.send(order, refundId)
  }

  /** What Stripe reports about a refund, also about one that somebody made in the Stripe Dashboard. */
  async applyReport(stripeRefundId: string): Promise<void> {
    const refund = await this.gateway.getRefund(stripeRefundId)
    // As with a payment: the secret of the webhook and the key are from different accounts.
    if (!refund) throw Errors.paymentUnavailable(`Stripe reported the refund ${stripeRefundId}, but does not know it`)
    const intentId = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id
    const order = intentId ? await this.database.orders.findOne({ paymentIntentId: intentId }) : null
    if (!order) return
    await this.apply(order._id, refund.metadata?.refundId ?? refund.id, refund)
  }

  /** Finishes refunds that did not get to Stripe, and asks about those that are still on their way. */
  async finishPending(): Promise<void> {
    const orders = await this.database.orders.find({ 'refunds.status': 'pending' }).toArray()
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
    this.log.error({ orderId, refundId, stripeRefundId }, 'Stripe does not know a refund. Do the keys belong to another account?')
    await this.setStatus(orderId, refundId, 'failed', null, 'Stripe does not know the refund.')
  }

  private addRefund(order: OrderDocument, id: string, amount: number, reason: string, by: string | null): void {
    order.refunds.push({ id, stripeRefundId: null, amount, status: 'pending', reason, createdAt: new Date() })
    countRefund(order, amount)
    addEvent(order, 'refundRequested', by, reason)
  }

  private async send(order: OrderDocument, refundId: string): Promise<OrderDocument> {
    const refund = order.refunds.find(({ id }) => id === refundId)
    if (!refund || refund.status !== 'pending' || refund.stripeRefundId || !order.paymentIntentId) return order
    try {
      // An earlier try may have reached Stripe without us hearing the answer, longer ago than the idempotency key lives.
      const known = await this.gateway.findRefund(order.paymentIntentId, refundId)
      return await this.apply(order._id, refundId, known ?? await this.gateway.createRefund(order.paymentIntentId, refundId, refund.amount))
    } catch (error) {
      if (error instanceof StripeRefusal) {
        this.log.error({ err: error, orderId: order._id, refundId }, 'Stripe refused a refund')
        return this.setStatus(order._id, refundId, 'failed', null, error.message)
      }
      if (error instanceof AppError) {
        // It stays pending, and the job tries it again.
        this.log.warn({ err: error, orderId: order._id, refundId }, 'A refund could not be sent to Stripe yet')
        return order
      }
      throw error
    }
  }

  private apply(orderId: ObjectId, refundId: string, refund: Stripe.Refund): Promise<OrderDocument> {
    const statuses: Record<string, RefundStatus> = { succeeded: 'succeeded', failed: 'failed', canceled: 'failed' }
    return this.setStatus(orderId, refundId, statuses[refund.status ?? ''] ?? 'pending', refund, refund.failure_reason ?? '')
  }

  private setStatus(orderId: ObjectId, refundId: string, status: RefundStatus, report: Stripe.Refund | null, note: string): Promise<OrderDocument> {
    return this.store.change(orderId, async (order, session) => {
      let refund = order.refunds.find(({ id }) => id === refundId)
      const isNew = !refund
      if (!refund) {
        if (!report || status === 'failed') return false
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
        await this.mails.queue(order.customer.email, this.templates.orderRefunded(order, refund.amount), session)
      }
      if (status === 'failed') {
        order.refundedAmount -= refund.amount
        order.owedAmount += refund.amount
        addEvent(order, 'refundFailed', null, note)
      }
      const wasUnpaid = order.status === 'pendingPayment'
      updateRefundedStatus(order)
      if (wasUnpaid && order.status === 'refunded') {
        // The report of the refund was faster than the one of the payment. That one changes nothing any more, so the order ends here.
        order.reservedUntil = null
        order.isPaymentProcessing = false
        order.isRestocked = true
        await this.store.returnStock(order.lines, session)
      }
    })
  }

  private addForeignRefund(order: OrderDocument, id: string, report: Stripe.Refund): OrderRefund {
    const refund: OrderRefund = { id, stripeRefundId: report.id, amount: report.amount, status: 'pending', reason: 'Made in the Stripe Dashboard', createdAt: new Date() }
    order.refunds.push(refund)
    countRefund(order, refund.amount)
    addEvent(order, 'refundRequested', null, refund.reason)
    return refund
  }
}

/** Nobody says whether a refund repeats one that failed. So what is still owed is paid first, and it is owed again when this one fails too. */
function countRefund(order: OrderDocument, amount: number): void {
  order.refundedAmount += amount
  order.owedAmount = Math.max(0, order.owedAmount - amount)
}

/** An order is refunded when the whole amount arrived. When the bank sends a refund back, the order is again what it was. */
function updateRefundedStatus(order: OrderDocument): void {
  if (order.status === 'cancelled') return
  const paidBack = order.refunds.filter(({ status }) => status === 'succeeded').reduce((sum, { amount }) => sum + amount, 0)
  if (paidBack === order.totals.total) order.status = 'refunded'
  else if (order.status === 'refunded') order.status = order.deliveredAt ? 'delivered' : order.shipment ? 'shipped' : 'paid'
}
