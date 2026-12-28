import type { CancelReason, PaidWithDTO, PaymentDTO } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import type Stripe from 'stripe'
import type { Database } from '../../database/database.ts'
import { AppError, Errors } from '../../errors.ts'
import type { Logger } from '../../log.ts'
import type { OrderDocument } from '../../models/orders/order.document.ts'
import type { PolicyVersionDocument } from '../../models/policies/policyVersion.document.ts'
import type { RateLimiter } from '../limits/rateLimiter.ts'
import type { AlertService } from '../mail/alert.service.ts'
import type { MailService } from '../mail/mail.service.ts'
import type { MailTemplates } from '../mail/templates.ts'
import { addEvent, type OrderStore } from '../orders/order.store.ts'
import type { PolicyService } from '../policies/policy.service.ts'
import type { DisputeService } from './dispute.service.ts'
import { settleMoney } from './orderMoney.ts'
import type { RefundService } from './refund.service.ts'
import { cancelReasonOf, idOf, paidWithOf, type StripeGateway } from './stripe.gateway.ts'

/** A direct debit can take days. The goods stay reserved, and the job looks again after this time. */
const PROCESSING_RECHECK = 60 * 60_000
/** Whoever tries out stolen cards gets no more of them for one order. A person who mistypes does not get there. */
export const MAX_FAILED_TRIES = 10
const TOO_MANY_TRIES = { note: `${MAX_FAILED_TRIES} tries to pay failed.` }
const PAYMENT_MISSING = { note: 'Stripe does not know the payment.' }
/** Never changes: an order that has this note is not reported again. */
const WRONG_AMOUNT = 'Stripe has a payment with another amount or currency than this order, so the order does not become paid. Look at it in the Dashboard.'

/** Every event that the shop needs from Stripe. The webhook has to send all of them, and what it did not bring is looked for in the same list. */
export const HANDLED_EVENTS = [
  'payment_intent.succeeded', 'payment_intent.processing', 'payment_intent.payment_failed', 'payment_intent.canceled',
  'refund.created', 'refund.updated', 'refund.failed',
  'charge.dispute.created', 'charge.dispute.updated', 'charge.dispute.closed', 'charge.dispute.funds_withdrawn', 'charge.dispute.funds_reinstated',
] as const satisfies Stripe.Event['type'][]
export type HandledEvent = Extract<Stripe.Event, { type: (typeof HANDLED_EVENTS)[number] }>
export const isHandled = (event: Stripe.Event): event is HandledEvent => HANDLED_EVENTS.some((type) => type === event.type)

/** For the history of the order, which only admins see. */
const CANCEL_NOTES: Record<CancelReason, string> = {
  customer: 'Canceled by the customer.',
  expired: 'It was not paid in time.',
  newCheckout: 'The customer started a new checkout.',
  shop: 'The payment was canceled at Stripe.',
}
interface CancelDetails {
  by?: string
  note?: string
}

const hasAmountOf = ({ totals, currency }: OrderDocument, intent: Stripe.PaymentIntent): boolean =>
  intent.amount_received === totals.total && intent.currency === currency

const hasTooManyTries = ({ status, isPaymentProcessing, failedChargeIds = [] }: OrderDocument): boolean =>
  status === 'pendingPayment' && !isPaymentProcessing && failedChargeIds.length >= MAX_FAILED_TRIES

const isOver = ({ reservedUntil }: OrderDocument): boolean => reservedUntil !== null && reservedUntil < new Date()

/**
 * Keeps an order and its payment at Stripe the same. The rule is simple: only Stripe says whether an order is paid, never the
 * browser. Every way that leads here (the webhook, the customer who comes back, the job) asks Stripe for the current state and gives
 * it to `apply`. So it does not matter if a message is lost, comes twice or comes in the wrong order.
 */
export class PaymentService {
  private readonly database: Database
  private readonly store: OrderStore
  private readonly gateway: StripeGateway
  private readonly disputes: DisputeService
  private readonly refunds: RefundService
  private readonly policies: PolicyService
  private readonly alerts: AlertService
  private readonly mails: MailService
  private readonly templates: MailTemplates
  private readonly limiter: RateLimiter
  private readonly log: Logger

  constructor(services: {
    database: Database
    store: OrderStore
    gateway: StripeGateway
    disputes: DisputeService
    refunds: RefundService
    policies: PolicyService
    alerts: AlertService
    mails: MailService
    templates: MailTemplates
    limiter: RateLimiter
    log: Logger
  }) {
    this.database = services.database
    this.store = services.store
    this.gateway = services.gateway
    this.disputes = services.disputes
    this.refunds = services.refunds
    this.policies = services.policies
    this.alerts = services.alerts
    this.mails = services.mails
    this.templates = services.templates
    this.limiter = services.limiter
    this.log = services.log
  }

  /** Opens the payment, or returns the one that is open already. */
  async start(orderId: ObjectId, customerId: ObjectId): Promise<PaymentDTO> {
    await this.limiter.check('payment', customerId.toHexString())
    const order = await this.store.getOwn(orderId, customerId)
    if (order.status !== 'pendingPayment' || isOver(order)) throw Errors.orderWrongStatus()

    // Stripe did not answer when the last try was counted.
    if (hasTooManyTries(order)) {
      await this.closeUnpaid(orderId, 'shop', TOO_MANY_TRIES)
      throw Errors.orderWrongStatus()
    }

    const intent = order.paymentIntentId ? await this.gateway.getIntent(order.paymentIntentId) : await this.createIntent(order)
    if (!intent) {
      await this.closeUnpaid(orderId, 'shop', PAYMENT_MISSING)
      throw Errors.orderWrongStatus()
    }
    if (!order.paymentIntentId) {
      const saved = await this.store.change(orderId, (current) => {
        if (current.status !== 'pendingPayment' || current.paymentIntentId) return false
        current.paymentIntentId = intent.id
        current.isLive = intent.livemode
      })
      // The order was cancelled in the meantime. Nobody has seen the payment yet, so nobody can have paid.
      if (saved.paymentIntentId !== intent.id) {
        await this.gateway.cancelIntent(intent.id, 'shop')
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
    await this.limiter.check('payment', customerId.toHexString())
    const order = await this.store.getOwn(orderId, customerId)
    if (order.status !== 'pendingPayment' || !order.paymentIntentId) return order
    const intent = await this.gateway.getIntent(order.paymentIntentId)
    if (!intent) return this.closeUnpaid(orderId, 'shop', PAYMENT_MISSING)
    await this.applyAndCount(intent)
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
        if (event.data.object.metadata.orderId) await this.applyReport(event.data.object.id)
        break
      case 'refund.created':
      case 'refund.updated':
      case 'refund.failed':
        await this.refunds.applyReport(event.data.object.id)
        break
      case 'charge.dispute.created':
      case 'charge.dispute.updated':
      case 'charge.dispute.closed':
      case 'charge.dispute.funds_withdrawn':
      case 'charge.dispute.funds_reinstated':
        // Stripe does not say which of them tells that a lost dispute was won later. Each one leads to the same look at the dispute.
        await this.applyDispute(event.data.object.id)
        break
      default:
        // Does not compile when an event of the list has no case here.
        event satisfies Exclude<Stripe.Event, HandledEvent>
    }
  }

  /**
   * Cancels an order that is not paid and returns its goods to the stock. The payment is cancelled first: after that, nobody can pay
   * for an order that no longer exists. When the customer was faster, the order is paid instead, or still waits for the bank.
   * Only an order that ran out of time gets an email, because nobody is looking at the page any more.
   *
   * The keys of the shop can be of the other mode since the payment was opened, and then Stripe cannot cancel it. A test payment brings no money,
   * so its order just ends. An order for real money stays as it is, with its goods: somebody could still pay it.
   */
  async closeUnpaid(orderId: ObjectId, reason: CancelReason, details: CancelDetails = {}): Promise<OrderDocument> {
    const order = await this.store.get(orderId)
    if (order.status !== 'pendingPayment') return order
    let isPaymentUnknown = false
    const isOfOtherMode = this.gateway.isOfOtherMode(order)
    if (isOfOtherMode && order.isLive) throw Errors.paymentUnavailable(`The payment ${order.paymentIntentId} is a live one, and the shop runs with test keys`)
    if (order.paymentIntentId && !isOfOtherMode) {
      const intent = await this.endIntent(order.paymentIntentId, reason)
      isPaymentUnknown = !intent
      // The order closes now, so this is logged once.
      if (!intent) this.log.warn({ orderId, intentId: order.paymentIntentId }, 'Stripe does not know a payment. Do the keys belong to another account?')
      else if (intent.status !== 'canceled') {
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
      current.cancelledAt = new Date()
      current.cancelReason = reason
      current.reservedUntil = null
      current.isPaymentProcessing = false
      current.isRestocked = true
      addEvent(current, 'cancelled', details.by ?? null, details.note ?? CANCEL_NOTES[reason])
      await this.store.returnStock(current.lines, session)
      if (reason === 'expired') await this.mails.queue(current.customer.email, this.templates.orderExpired(current), session)
      if (isPaymentUnknown) await this.alerts.aboutOrder('unknownPayment', current, current.totals.total, session)
    })
    return closed.status === 'pendingPayment' ? this.closeUnpaid(orderId, reason, details) : closed
  }

  /** Throws when the bank is working on one of the payments, because that order is as good as paid. */
  async closeUnpaidOrdersOf(customerId: ObjectId, reason: CancelReason, details?: CancelDetails): Promise<void> {
    // The oldest first: a customer can only have a newer one next to it when the older one is with the bank. So this stops before
    // it has cancelled anything.
    const filter = { 'customer.id': customerId, status: 'pendingPayment' } as const
    const orders = await this.database.orders.find(filter, { projection: { _id: 1 } }).sort({ createdAt: 1 }).toArray()
    for (const { _id } of orders) {
      const { status } = await this.closeUnpaid(_id, reason, details)
      if (status === 'pendingPayment') throw Errors.paymentInProgress()
    }
  }

  /** Orders whose time is over. It also finds payments whose webhook never arrived. With test keys, those for real money wait: see `closeUnpaid`. */
  async closeExpired(): Promise<void> {
    const orders = await this.database.orders.find({ reservedUntil: { $lt: new Date() }, ...(!this.gateway.isLive && { isLive: { $ne: true } }) }, { projection: { _id: 1 } }).toArray()
    for (const { _id } of orders) {
      try {
        await this.closeUnpaid(_id, 'expired')
      } catch (error) {
        this.log.error({ err: error, orderId: _id }, 'An unpaid order could not be closed and is tried again')
      }
    }
  }

  /** Opens the payment at Stripe. An order that is too small for Stripe can never be paid, so its goods do not wait for its time. */
  private async createIntent(order: OrderDocument): Promise<Stripe.PaymentIntent> {
    try {
      return await this.gateway.createIntent(order)
    } catch (error) {
      if (error instanceof AppError && error.code === 'payment.amount_too_small') {
        await this.closeUnpaid(order._id, 'shop', { note: 'The total is too small for Stripe.' })
      }
      throw error
    }
  }

  /**
   * Makes sure that nobody can pay any more, and returns the payment as it is then, or null when Stripe does not know it. A payment in
   * `processing` is left alone: the customer has agreed to the debit, and Stripe would let us cancel it. If they agree between the
   * look and the cancel, it is cancelled together with the order. Then nothing is charged, and they see that the order is cancelled.
   */
  private async endIntent(id: string, reason: CancelReason): Promise<Stripe.PaymentIntent | null> {
    const intent = await this.gateway.getIntent(id)
    if (!intent || ['processing', 'succeeded', 'canceled'].includes(intent.status)) return intent
    return this.gateway.cancelIntent(id, reason)
  }

  private async applyReport(intentId: string): Promise<void> {
    const intent = await this.gateway.getIntent(intentId)
    // The secret of the webhook and the key are from different accounts. With an error, Stripe sends the event again for some days.
    if (!intent) throw Errors.paymentUnavailable(`Stripe reported the payment ${intentId}, but does not know it`)
    await this.applyAndCount(intent)
  }

  /** Ends the order after too many failed tries. When Stripe does not answer to that, this fails, and the event comes again. */
  private async applyAndCount(intent: Stripe.PaymentIntent): Promise<void> {
    const order = await this.apply(intent)
    if (order && hasTooManyTries(order)) await this.closeUnpaid(order._id, 'shop', TOO_MANY_TRIES)
  }

  /** Brings the order to the state of its payment. Doing it twice changes nothing. Returns null when the payment is not of an order here. */
  private async apply(intent: Stripe.PaymentIntent): Promise<OrderDocument | null> {
    const { orderId } = intent.metadata
    if (!orderId || !ObjectId.isValid(orderId)) return null
    const id = new ObjectId(orderId)
    const order = await this.database.orders.findOne({ _id: id })
    // Another shop with another database can use the same Stripe account, such as a test system.
    if (!order || order.paymentIntentId !== intent.id) return null

    if (intent.status === 'canceled') {
      // Mostly this is our own cancel, when its report was faster than our write, or the server stopped in between.
      return this.closeUnpaid(id, cancelReasonOf(intent) ?? (isOver(order) ? 'expired' : 'shop'))
    }
    // Before the transaction, which must not wait for Stripe. Only an order that still waits can become paid, so a repeated report does not ask again.
    const paidWith = intent.status === 'succeeded' && order.status === 'pendingPayment' ? await this.readPaidWith(id, intent) : null
    if (intent.status === 'succeeded' && !hasAmountOf(order, intent)) await this.noteWrongAmount(id)
    const policyTexts = intent.status === 'succeeded' && order.status === 'pendingPayment' ? await this.readPolicies(order) : []
    const changed = await this.store.change(id, async (current, session) => {
      if (current.status !== 'pendingPayment') return false
      // The version before opened the payment.
      current.isLive ??= intent.livemode
      if (intent.status === 'succeeded') {
        // It cannot happen, because the amount comes from the order. If it does, a person has to look at it.
        if (!hasAmountOf(current, intent)) {
          throw new Error(`The payment ${intent.id} does not have the amount of the order ${current.number}`)
        }
        current.status = 'paid'
        current.paidAt = new Date()
        current.paidWith = paidWith
        current.reservedUntil = null
        current.isPaymentProcessing = false
        current.paymentError = null
        addEvent(current, 'paid')
        // Refunds or a dispute can have been reported before.
        settleMoney(current)
        await this.mails.queue(current.customer.email, this.templates.orderPaid(current, policyTexts), session)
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
      const chargeId = intent.last_payment_error && idOf(intent.latest_charge)
      const failedChargeIds = current.failedChargeIds ?? []
      // One that failed before the bank was asked has no charge of its own, and does not count.
      const isNewTry = chargeId !== null && !failedChargeIds.includes(chargeId)
      if (!isNewTry && !current.isPaymentProcessing && current.paymentError === error) return false
      current.isPaymentProcessing = false
      current.paymentError = error
      if (isNewTry) current.failedChargeIds = [...failedChargeIds, chargeId]
      if (error || isNewTry) addEvent(current, 'paymentFailed', null, error ?? '')
    })
    if (intent.status === 'succeeded' && changed.status === 'cancelled') {
      this.log.warn({ orderId, intentId: intent.id }, 'A payment arrived for a cancelled order and is paid back')
      await this.refunds.refundLatePayment(id)
    }
    return changed
  }

  /** A change of its own: the transaction that finds it out as well throws, and takes back everything that was written in it, also an email. */
  private async noteWrongAmount(orderId: ObjectId): Promise<void> {
    await this.store.change(orderId, async (order, session) => {
      if (order.status !== 'pendingPayment' || order.events.some(({ note }) => note === WRONG_AMOUNT)) return false
      addEvent(order, 'paymentFailed', null, WRONG_AMOUNT)
      await this.alerts.aboutOrder('wrongAmount', order, order.totals.total, session)
    })
  }

  /** Only for the page of the order. So whatever goes wrong here, such as a key that may not read it, never stops the order from becoming paid. */
  private async readPaidWith(orderId: ObjectId, intent: Stripe.PaymentIntent): Promise<PaidWithDTO | null> {
    const chargeId = idOf(intent.latest_charge)
    if (!chargeId) return null
    try {
      return paidWithOf(await this.gateway.getCharge(chargeId))
    } catch (error) {
      this.log.warn({ err: error, orderId, intentId: intent.id }, 'How an order was paid could not be read. It becomes paid without it')
      return null
    }
  }

  /** Only for the email. Null when they could not be read: then it has links to them, and the order becomes paid all the same. */
  private async readPolicies(order: OrderDocument): Promise<PolicyVersionDocument[] | null> {
    try {
      return await this.policies.findForOrder(order.policies)
    } catch (error) {
      this.log.warn({ err: error, orderId: order._id }, 'The terms of an order could not be read. Its email gets links to them instead of the texts')
      return null
    }
  }

  /**
   * The payment comes first when the order does not know it yet, so that the order becomes paid, with its date and its email, before the bank
   * takes the money. An order that was canceled starts to pay a late payment back. It has to, whatever becomes of the dispute: when the bank
   * decides for the shop, the customer is owed that money, and nothing else would say so.
   */
  private async applyDispute(disputeId: string): Promise<void> {
    const intentId = idOf((await this.disputes.read(disputeId)).payment_intent)
    const order = intentId ? await this.database.orders.findOne({ paymentIntentId: intentId }) : null
    if (!intentId || !order) return
    if (order.status === 'pendingPayment' || order.status === 'cancelled') await this.applyReport(intentId)
    await this.disputes.apply(order._id, disputeId)
  }
}
