import type { PaymentDTO } from '@webshop/contracts'
import { ObjectId } from 'mongodb'
import type Stripe from 'stripe'
import type { Database } from '../database/database.ts'
import type { OrderDocument } from '../database/documents.ts'
import { Errors } from '../errors.ts'
import type { Logger } from '../log.ts'
import type { MailService } from '../mail/mail.service.ts'
import type { MailTemplates } from '../mail/templates.ts'
import { addEvent, type OrderStore } from './order.store.ts'
import type { RefundService } from './refund.service.ts'
import type { StripeGateway } from './stripe.gateway.ts'

/** A direct debit can take days. The goods stay reserved, and the job looks again after this time. */
const PROCESSING_RECHECK = 60 * 60_000

/**
 * Keeps an order and its payment at Stripe the same. The rule is simple: only Stripe says whether an order is paid, never the
 * browser. Every way that leads here (the webhook, the customer who comes back, the job) asks Stripe for the current state and gives
 * it to `apply`. So it does not matter if a message is lost, comes twice or comes in the wrong order.
 */
export class PaymentService {
  private readonly database: Database
  private readonly store: OrderStore
  private readonly gateway: StripeGateway
  private readonly refunds: RefundService
  private readonly mails: MailService
  private readonly templates: MailTemplates
  private readonly log: Logger

  constructor(services: {
    database: Database
    store: OrderStore
    gateway: StripeGateway
    refunds: RefundService
    mails: MailService
    templates: MailTemplates
    log: Logger
  }) {
    this.database = services.database
    this.store = services.store
    this.gateway = services.gateway
    this.refunds = services.refunds
    this.mails = services.mails
    this.templates = services.templates
    this.log = services.log
  }

  /** Opens the payment, or returns the one that is open already. */
  async start(orderId: ObjectId, customerId: ObjectId): Promise<PaymentDTO> {
    const order = await this.store.getOwn(orderId, customerId)
    if (order.status !== 'pendingPayment' || (order.reservedUntil && order.reservedUntil < new Date())) throw Errors.orderWrongStatus()

    const intent = order.paymentIntentId ? await this.gateway.getIntent(order.paymentIntentId) : await this.gateway.createIntent(order)
    if (!order.paymentIntentId) {
      const saved = await this.store.change(orderId, (current) => {
        if (current.status !== 'pendingPayment' || current.paymentIntentId) return false
        current.paymentIntentId = intent.id
      })
      // The order was cancelled in the meantime. Nobody has seen the payment yet, so nobody can have paid.
      if (saved.paymentIntentId !== intent.id) {
        await this.gateway.cancelIntent(intent.id)
        throw Errors.orderWrongStatus()
      }
    }
    if (intent.status === 'succeeded' || intent.status === 'canceled' || intent.status === 'processing') {
      await this.apply(intent)
      throw intent.status === 'processing' ? Errors.paymentInProgress() : Errors.orderWrongStatus()
    }
    if (!intent.client_secret) throw Errors.paymentUnavailable('Stripe sent no client secret')
    return { clientSecret: intent.client_secret }
  }

  /** The customer comes back from the payment form. This does not wait for the webhook, which can be slow. */
  async refresh(orderId: ObjectId, customerId: ObjectId): Promise<OrderDocument> {
    const order = await this.store.getOwn(orderId, customerId)
    if (order.status !== 'pendingPayment' || !order.paymentIntentId) return order
    await this.apply(await this.gateway.getIntent(order.paymentIntentId))
    return this.store.get(orderId)
  }

  /** An event is only a hint that something changed. What changed is read from Stripe. */
  async handleEvent(event: Stripe.Event): Promise<void> {
    switch (event.type) {
      case 'payment_intent.succeeded':
      case 'payment_intent.processing':
      case 'payment_intent.payment_failed':
      case 'payment_intent.canceled':
        // Other systems may use the same Stripe account. Their payments have no order here.
        if (event.data.object.metadata.orderId) await this.apply(await this.gateway.getIntent(event.data.object.id))
        break
      case 'refund.created':
      case 'refund.updated':
      case 'refund.failed':
        await this.refunds.applyReport(await this.gateway.getRefund(event.data.object.id))
        break
      case 'charge.dispute.created':
      case 'charge.dispute.closed':
        await this.applyDispute(event.data.object, event.type === 'charge.dispute.created')
        break
      default:
    }
  }

  /**
   * Cancels an order that is not paid and returns its goods to the stock. The payment is cancelled first: after that, nobody can pay
   * for an order that no longer exists. When the customer was faster, the order is paid instead.
   */
  async closeUnpaid(orderId: ObjectId, reason: string, by: string | null, tellCustomer = false): Promise<OrderDocument> {
    const order = await this.store.get(orderId)
    if (order.status !== 'pendingPayment') return order
    if (order.paymentIntentId) {
      const intent = await this.gateway.cancelIntent(order.paymentIntentId)
      if (intent.status !== 'canceled') {
        await this.apply(intent)
        return this.store.change(orderId, (current) => {
          if (current.status !== 'pendingPayment') return false
          current.reservedUntil = new Date(Date.now() + PROCESSING_RECHECK)
        })
      }
    }
    const closed = await this.store.change(orderId, async (current, session) => {
      // A payment was opened since the order was read. The next round cancels it too.
      if (current.status !== 'pendingPayment' || current.paymentIntentId !== order.paymentIntentId) return false
      current.status = 'cancelled'
      current.reservedUntil = null
      current.isPaymentProcessing = false
      current.isRestocked = true
      addEvent(current, 'cancelled', by, reason)
      await this.store.returnStock(current.lines, session)
      if (tellCustomer) await this.mails.queue(current.customer.email, this.templates.orderExpired(current), session)
    })
    return closed.status === 'pendingPayment' ? this.closeUnpaid(orderId, reason, by, tellCustomer) : closed
  }

  async closeUnpaidOrdersOf(customerId: ObjectId, reason: string): Promise<void> {
    const orders = await this.database.orders.find({ 'customer.id': customerId, status: 'pendingPayment' }, { projection: { _id: 1 } }).toArray()
    for (const { _id } of orders) await this.closeUnpaid(_id, reason, null)
  }

  /** Orders whose time is over. It also finds payments whose webhook never arrived. */
  async closeExpired(): Promise<void> {
    const orders = await this.database.orders.find({ reservedUntil: { $lt: new Date() } }, { projection: { _id: 1 } }).toArray()
    for (const { _id } of orders) {
      try {
        await this.closeUnpaid(_id, 'It was not paid in time.', null, true)
      } catch (error) {
        this.log.error({ err: error, orderId: _id }, 'An unpaid order could not be closed and is tried again')
      }
    }
  }

  /** Brings the order to the state of its payment. Doing it twice changes nothing. */
  private async apply(intent: Stripe.PaymentIntent): Promise<void> {
    const { orderId } = intent.metadata
    if (!orderId || !ObjectId.isValid(orderId)) return
    const id = new ObjectId(orderId)
    const order = await this.database.orders.findOne({ _id: id })
    // Another shop with another database can use the same Stripe account, such as a test system.
    if (!order || order.paymentIntentId !== intent.id) return

    if (intent.status === 'canceled') {
      await this.closeUnpaid(id, 'The payment was cancelled at Stripe.', null)
      return
    }
    const changed = await this.store.change(id, async (current, session) => {
      if (current.status !== 'pendingPayment') return false
      if (intent.status === 'succeeded') {
        // It cannot happen, because the amount comes from the order. If it does, a person has to look at it.
        if (intent.amount_received !== current.totals.total || intent.currency !== current.currency) {
          throw new Error(`The payment ${intent.id} does not have the amount of the order ${current.number}`)
        }
        current.status = 'paid'
        current.paidAt = new Date()
        current.reservedUntil = null
        current.isPaymentProcessing = false
        current.paymentError = null
        addEvent(current, 'paid')
        await this.mails.queue(current.customer.email, this.templates.orderPaid(current), session)
        return
      }
      if (intent.status === 'processing') {
        if (current.isPaymentProcessing) return false
        current.isPaymentProcessing = true
        current.paymentError = null
        current.reservedUntil = new Date(Date.now() + PROCESSING_RECHECK)
        addEvent(current, 'paymentProcessing')
        return
      }
      const error = intent.last_payment_error?.message ?? null
      if (!current.isPaymentProcessing && current.paymentError === error) return false
      current.isPaymentProcessing = false
      current.paymentError = error
      if (error) addEvent(current, 'paymentFailed', null, error)
    })
    if (intent.status === 'succeeded' && changed.status === 'cancelled') {
      this.log.warn({ orderId, intentId: intent.id }, 'A payment arrived for a cancelled order and is paid back')
      await this.refunds.refundLatePayment(id)
    }
  }

  private async applyDispute(dispute: Stripe.Dispute, isOpen: boolean): Promise<void> {
    const intentId = typeof dispute.payment_intent === 'string' ? dispute.payment_intent : dispute.payment_intent?.id
    const order = intentId ? await this.database.orders.findOne({ paymentIntentId: intentId }) : null
    if (!order) return
    await this.store.change(order._id, (current) => {
      const type = isOpen ? 'disputeOpened' : 'disputeClosed'
      const note = isOpen ? dispute.reason : dispute.status
      // The same event can come twice, and the end of a dispute before its start.
      if (current.events.some((event) => event.type === type || event.type === 'disputeClosed')) return false
      current.isDisputed = isOpen
      addEvent(current, type, null, note)
    })
  }
}
