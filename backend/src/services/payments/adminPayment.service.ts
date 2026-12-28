import { RISK_LEVELS, type AdminPaymentDTO, type PaymentState } from '@webshop/shared'
import type { ObjectId } from 'mongodb'
import type Stripe from 'stripe'
import { AppError } from '../../errors.ts'
import type { Logger } from '../../log.ts'
import type { RateLimiter } from '../limits/rateLimiter.ts'
import type { OrderStore } from '../orders/order.store.ts'
import type { DisputeService } from './dispute.service.ts'
import { idOf, isMissingRight, paidWithOf, type StripeGateway } from './stripe.gateway.ts'

/** A status that is not here waits for the customer. */
const STATES: Partial<Record<Stripe.PaymentIntent.Status, PaymentState>> = { processing: 'processing', succeeded: 'succeeded', canceled: 'cancelled' }
const NOTHING_KNOWN = { charge: null, fee: null, left: null, notRead: null }

/**
 * Shows admins the payment of an order as Stripe has it now. Nothing of the payment is stored, and nothing in the shop is decided by it. Only a
 * dispute that is open here is read again and written down on the way, because it can have ended without a report.
 */
export class AdminPaymentService {
  private readonly store: OrderStore
  private readonly gateway: StripeGateway
  private readonly disputes: DisputeService
  private readonly limiter: RateLimiter
  private readonly log: Logger

  constructor(services: { store: OrderStore; gateway: StripeGateway; disputes: DisputeService; limiter: RateLimiter; log: Logger }) {
    this.store = services.store
    this.gateway = services.gateway
    this.disputes = services.disputes
    this.limiter = services.limiter
    this.log = services.log
  }

  /**
   * Three requests for the payment, one after the other, because each one names the next and needs a right of its own. Without the first
   * answer there is nothing to show, so that is an error. When a later one fails, the answer has everything up to there and says what is missing.
   */
  async get(orderId: ObjectId, adminId: ObjectId): Promise<AdminPaymentDTO> {
    await this.limiter.check('payment', adminId.toHexString())
    const order = await this.store.get(orderId)
    const { paymentIntentId, personalDataRemovedAt } = order
    if (!paymentIntentId) return { ...NOTHING_KNOWN, state: 'none' }
    const intent = await this.gateway.getIntentToShow(paymentIntentId)
    if (!intent) return { ...NOTHING_KNOWN, state: 'unknown' }
    await this.disputes.refreshOpen(order)

    const payment: AdminPaymentDTO = { ...NOTHING_KNOWN, state: STATES[intent.status] ?? 'open' }
    const chargeId = idOf(intent.latest_charge)
    if (!chargeId) return payment
    try {
      const charge = await this.gateway.getCharge(chargeId)
      const known = toChargeDTO(charge)
      // Stripe still has the card and the receipt. But they lead to the person, whose data was removed here.
      payment.charge = personalDataRemovedAt ? { ...known, paidWith: null, receiptUrl: null } : known
      // Stripe writes the fee down some time after the payment.
      const transactionId = isCharged(charge) ? idOf(charge.balance_transaction) : null
      if (!transactionId) return payment
      const transaction = await this.gateway.getBalanceTransaction(transactionId)
      payment.fee = { amount: transaction.fee, currency: transaction.currency }
      if (transaction.currency === charge.currency && !charge.disputed) payment.left = transaction.net - charge.amount_refunded
    } catch (error) {
      if (!(error instanceof AppError)) throw error
      const part = payment.charge ? 'fee' : 'charge'
      this.log.warn({ err: error, orderId, part }, 'A part of a payment could not be read')
      payment.notRead = { part, reason: isMissingRight(error) ? 'notAllowed' : 'noAnswer' }
    }
    return payment
  }
}

const isCharged = ({ status }: Stripe.Charge): boolean => status === 'succeeded'

const toChargeDTO = (charge: Stripe.Charge): NonNullable<AdminPaymentDTO['charge']> => ({
  paidWith: paidWithOf(charge),
  // While a bank works on a debit, and after it refused one, no money has come, whatever was captured.
  charged: isCharged(charge) ? charge.amount_captured : 0,
  refunded: charge.amount_refunded,
  risk: RISK_LEVELS.find((level) => level === charge.outcome?.risk_level) ?? null,
  receiptUrl: charge.receipt_url,
})
