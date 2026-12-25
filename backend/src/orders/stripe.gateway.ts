import Stripe from 'stripe'
import type { Config } from '../config.ts'
import type { OrderDocument } from '../database/documents.ts'
import { Errors } from '../errors.ts'

/** Stripe said no, for a reason that does not go away by trying again. */
export class StripeRefusal extends Error {}

/**
 * The only file that talks to Stripe. The version of its API is the one that this version of the `stripe` package was made for, so
 * the answers change only with an update of the package.
 */
export class StripeGateway {
  private readonly stripe: Stripe
  private readonly webhookSecret: string
  private readonly shopName: string

  constructor(config: Config) {
    const { secretKey, webhookSecret, apiUrl } = config.stripe
    this.webhookSecret = webhookSecret
    this.shopName = config.shop.name
    this.stripe = new Stripe(secretKey, {
      // The package repeats a request with the same idempotency key, so a lost answer never pays twice.
      maxNetworkRetries: 2,
      timeout: 20_000,
      telemetry: false,
      ...(apiUrl && { host: apiUrl.hostname, port: apiUrl.port, protocol: apiUrl.protocol === 'http:' ? 'http' : 'https' }),
    })
  }

  /**
   * Calling it again for the same order returns the same payment. Stripe forgets the key after 24 hours at the earliest, and an order
   * that has no payment yet can only get one for as long as its goods are held, which is much shorter.
   */
  createIntent(order: OrderDocument): Promise<Stripe.PaymentIntent> {
    const { shippingAddress: address } = order
    return this.call(() => this.stripe.paymentIntents.create({
      amount: order.totals.total,
      currency: order.currency,
      // Which ways to pay are offered is set in the Stripe Dashboard and needs no new version of the shop.
      automatic_payment_methods: { enabled: true },
      description: `${this.shopName}, order ${order.number}`,
      metadata: { orderId: order._id.toHexString(), orderNumber: order.number },
      shipping: {
        name: address.name,
        address: {
          line1: address.line1, line2: address.line2, postal_code: address.postalCode, city: address.city, state: address.state, country: address.country,
        },
      },
    }, { idempotencyKey: `order-${order._id.toHexString()}` }))
  }

  getIntent(id: string): Promise<Stripe.PaymentIntent> {
    return this.call(() => this.stripe.paymentIntents.retrieve(id))
  }

  /** Returns the payment as it is afterwards. It is not cancelled when the customer was faster. */
  async cancelIntent(id: string): Promise<Stripe.PaymentIntent> {
    try {
      return await this.call(() => this.stripe.paymentIntents.cancel(id))
    } catch (error) {
      if (error instanceof StripeRefusal) return this.getIntent(id)
      throw error
    }
  }

  /** `refundId` is ours. Calling it again with the same one pays back once, but only for 24 hours. Later, `findRefund` has to come first. */
  createRefund(paymentIntentId: string, refundId: string, amount: number): Promise<Stripe.Refund> {
    return this.call(() => this.stripe.refunds.create(
      { payment_intent: paymentIntentId, amount, metadata: { refundId } }, { idempotencyKey: `refund-${refundId}` },
    ))
  }

  /** The refund that was made with our `refundId`, or null when Stripe has none. */
  findRefund(paymentIntentId: string, refundId: string): Promise<Stripe.Refund | null> {
    return this.call(async () => {
      for await (const refund of this.stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 })) {
        if (refund.metadata?.refundId === refundId) return refund
      }
      return null
    })
  }

  getRefund(id: string): Promise<Stripe.Refund> {
    return this.call(() => this.stripe.refunds.retrieve(id))
  }

  /** Reads an event of the webhook. Null when the signature is wrong or too old, so when it is not from Stripe. */
  readEvent(body: Buffer, signature: string): Stripe.Event | null {
    try {
      return this.stripe.webhooks.constructEvent(body, signature, this.webhookSecret)
    } catch (error) {
      if (error instanceof Stripe.errors.StripeSignatureVerificationError) return null
      throw error
    }
  }

  private async call<T>(request: () => Promise<T>): Promise<T> {
    try {
      return await request()
    } catch (error) {
      if (error instanceof Stripe.errors.StripeInvalidRequestError || error instanceof Stripe.errors.StripeCardError) {
        throw new StripeRefusal(error.message, { cause: error })
      }
      // No connection, a limit, an error at Stripe, or a wrong key. The cause goes to the log.
      throw Errors.paymentUnavailable(error)
    }
  }
}
