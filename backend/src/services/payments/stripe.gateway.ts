import type { CancelReason, Currency, PaidWithDTO } from '@webshop/shared'
import Stripe from 'stripe'
import { AppError, Errors } from '../../errors.ts'
import type { OrderDocument } from '../../models/orders/order.document.ts'
import { isLive, type StripeSettings } from '../../settings/stripe.ts'

/** Sent along with a cancel, so that Stripe's report of it, which can be faster than our own write, tells why. */
const STRIPE_REASONS = { customer: 'requested_by_customer', expired: 'abandoned', newCheckout: 'duplicate' } as const

/** Null for a payment that was cancelled without one of our reasons, for example by Stripe itself. */
export const cancelReasonOf = (intent: Stripe.PaymentIntent): CancelReason | null =>
  (Object.keys(STRIPE_REASONS) as (keyof typeof STRIPE_REASONS)[]).find((reason) => STRIPE_REASONS[reason] === intent.cancellation_reason) ?? null

/** Null when Stripe does not say it. Only for cards it is certain that there are a brand and last digits, so all others have just their type. */
export const paidWithOf = ({ payment_method_details: details }: Stripe.Charge): PaidWithDTO | null =>
  details && { type: details.type, brand: details.card?.brand ?? null, last4: details.card?.last4 ?? null }

/** Stripe refers to another object by its id, or holds the whole object when that was asked for. */
export const idOf = (reference: string | { id: string } | null | undefined): string | null =>
  typeof reference === 'string' ? reference : reference?.id ?? null

/** Whether a call failed because the restricted key of the shop may not do this. Trying again does not help until somebody changes the key. */
export const isMissingRight = (error: unknown): boolean => error instanceof AppError && error.cause instanceof Stripe.errors.StripePermissionError

/** In the metadata of the payment that `StripeCheck` opens. It has no order, so the shop does nothing else with it. */
export const CHECK_PURPOSE = 'check-stripe'

/**
 * Stands behind the name of the shop on the bank statement of whoever pays with a card, for example "WEBSHOP* NO 100002". Stripe wants a letter
 * in it and keeps at least 10 characters free for it, which is enough up to the number 9999999.
 */
export const statementSuffixOf = (orderNumber: string): string => `NO ${orderNumber}`

/** What the shop reads from Stripe. A restricted key needs a right for each. */
export type ListName = 'paymentIntents' | 'charges' | 'refunds' | 'disputes' | 'balanceTransactions' | 'events'

export interface StripeProblem {
  type: string
  code: string | undefined
  status: number | undefined
  requestId: string | undefined
}
/** Stripe's own words for what went wrong with a request, without its message, which can hold a part of the key. Null when the error is not from Stripe. */
export function stripeProblemOf(error: unknown): StripeProblem | null {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (cause instanceof Stripe.errors.StripeError) return { type: cause.type, code: cause.code, status: cause.statusCode, requestId: cause.requestId }
  }
  return null
}
/** For a person. Never the message. */
export const wordsOf = ({ type, code }: StripeProblem): string => (code ? `${type}, ${code}` : type)

/** The same idempotency key came with another request before. */
const isKeyUsedOtherwise = (error: unknown): boolean => error instanceof AppError && error.cause instanceof Stripe.errors.StripeIdempotencyError

/** Stripe answered, but what it said did not stay the same for long enough to write it down. */
export class UnsettledError extends Error {}

const TEMPORARY = [
  UnsettledError, Stripe.errors.StripeConnectionError, Stripe.errors.StripeRateLimitError, Stripe.errors.StripeAPIError, Stripe.errors.StripeAuthenticationError,
]
/**
 * Whether the same call can work later: no connection, a limit, an error at Stripe, an object that kept changing, or a key that Stripe does not accept,
 * until somebody writes the right one. Everything else is about the one object, or about a right that is missing.
 */
export const isTemporary = (error: unknown): boolean => error instanceof AppError && TEMPORARY.some((kind) => error.cause instanceof kind)

/** The package refuses a signature of the webhook that is older than this, so a clock that is further ahead makes it refuse every one. */
export const CLOCK_TOLERANCE = 5 * 60_000

/** By how many milliseconds the clock of this server is ahead of Stripe's. NaN when the answer came without a time. */
const clockLeadOf = ({ lastResponse: { headers } }: Pick<Stripe.Response<unknown>, 'lastResponse'>): number => Date.now() - Date.parse(headers.date ?? '')

/** Null when the clock is right enough, or when that is not known. */
export const clockProblemOf = (lead: number): string | null =>
  Math.abs(lead) > CLOCK_TOLERANCE
    ? `The clock of this server is ${Math.round(Math.abs(lead) / 60_000)} minutes ${lead > 0 ? 'ahead of' : 'behind'} that of Stripe. Set it right.`
    : null

/** For what is only shown, and decides nothing about money. After a payment, or for a page, nobody waits a minute for it. */
const DETAIL_OPTIONS: Stripe.RequestOptions = { timeout: 5_000, maxNetworkRetries: 1 }

/** Stripe sends a list in pages, and the package asks for the next one by itself. */
async function readAll<T>(list: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = []
  for await (const item of list) items.push(item)
  return items
}

/** Stripe said no, for a reason that does not go away by trying again. */
export class StripeRefusal extends Error {
  /** Stripe's own code, such as `amount_too_small`. */
  readonly code: string | undefined

  constructor(error: Stripe.errors.StripeError) {
    super(error.message, { cause: error })
    this.code = error.code
  }
}

/**
 * The only file that talks to Stripe. The version of its API is the one that this version of the `stripe` package was made for, so
 * the answers change only with an update of the package.
 */
export class StripeGateway {
  /** Whether the keys are for real money. */
  readonly isLive: boolean
  private readonly stripe: Stripe
  private readonly publishableKey: string
  private readonly webhookSecret: string
  private readonly shopName: string

  constructor({ secretKey, publishableKey, webhookSecret, apiUrl }: StripeSettings, shopName: string) {
    this.isLive = isLive(secretKey)
    this.publishableKey = publishableKey
    this.webhookSecret = webhookSecret
    this.shopName = shopName
    this.stripe = new Stripe(secretKey, {
      // The package repeats a request with the same idempotency key, so a lost answer never pays twice.
      maxNetworkRetries: 2,
      timeout: 20_000,
      telemetry: false,
      ...(apiUrl && { host: apiUrl.hostname, port: apiUrl.port, protocol: apiUrl.protocol === 'http:' ? 'http' : 'https' }),
    })
  }

  /**
   * Whether the payment of the order was made with test keys and the shop has live ones now, or the other way round. Then Stripe says that it does
   * not know it, which means nothing. False for an order whose mode is not known.
   */
  isOfOtherMode(order: Pick<OrderDocument, 'isLive'>): boolean {
    return typeof order.isLive === 'boolean' && order.isLive !== this.isLive
  }

  /**
   * Calling it again for the same order returns the same payment. Stripe forgets the key after 24 hours at the earliest, and an order
   * that has no payment yet can only get one for as long as its goods are held, which is much shorter.
   */
  async createIntent(order: OrderDocument): Promise<Stripe.PaymentIntent> {
    const { shippingAddress: address } = order
    const params: Stripe.PaymentIntentCreateParams = {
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
    }
    const create = (request: Stripe.PaymentIntentCreateParams) =>
      this.call(() => this.stripe.paymentIntents.create(request, { idempotencyKey: `order-${order._id.toHexString()}` }))
    try {
      return await create({ ...params, statement_descriptor_suffix: statementSuffixOf(order.number) }).catch((error: unknown) => {
        // The version before sent the same key without the text for the statement, and Stripe wants the same request for the same key. Then it
        // returns the payment that is there.
        if (isKeyUsedOtherwise(error)) return create(params)
        throw error
      })
    } catch (error) {
      if (!(error instanceof StripeRefusal)) throw error
      throw error.code === 'amount_too_small' ? Errors.amountTooSmall() : Errors.paymentUnavailable(error)
    }
  }

  /**
   * Null when Stripe says that it does not exist, as after the keys changed to those of another account. A key that is wrong or may not
   * read payments, and everything that can pass, is `payment.unavailable` instead.
   */
  getIntent(id: string): Promise<Stripe.PaymentIntent | null> {
    return this.find(() => this.stripe.paymentIntents.retrieve(id))
  }

  /**
   * False when Stripe says that this account does not have the payment, so when the money can only be in another account. It is for an order
   * that is not of the other mode. When the shop does not know the mode, a test key is no answer, but `payment.unavailable`: it does not know the
   * live payments of its own account either. The other way round, a live key that does not know a test payment, no real money is at stake.
   */
  async knowsIntent(id: string, isTest: boolean): Promise<boolean> {
    if (await this.getIntent(id)) return true
    if (!this.isLive && !isTest) throw Errors.paymentUnavailable(`The test key does not know the payment ${id}, which can be a live one`)
    return false
  }

  /** Like `getIntent`, but gives up sooner. Only for a page that shows the payment. */
  getIntentToShow(id: string): Promise<Stripe.PaymentIntent | null> {
    return this.find(() => this.stripe.paymentIntents.retrieve(id, {}, DETAIL_OPTIONS))
  }

  /**
   * Returns the payment as it is afterwards. When the customer has paid already, it stays paid. A direct debit that the bank is working
   * on is no obstacle for Stripe: it is cancelled as well, for as long as the bank allows it. So look at the payment before.
   */
  async cancelIntent(id: string, reason: CancelReason): Promise<Stripe.PaymentIntent | null> {
    try {
      return await this.call(() => this.stripe.paymentIntents.cancel(id, reason === 'shop' ? {} : { cancellation_reason: STRIPE_REASONS[reason] }))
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

  /** Null under the same conditions as with `getIntent`. */
  getRefund(id: string): Promise<Stripe.Refund | null> {
    return this.find(() => this.stripe.refunds.retrieve(id))
  }

  /**
   * Every refund of a payment, also those of the Stripe Dashboard and those that failed. A payment that Stripe does not know has none: whether
   * Stripe answers that with an error or with an empty list is not documented. `knowsIntent` tells the two apart. Every other failure is
   * `payment.unavailable`.
   */
  async listRefunds(paymentIntentId: string): Promise<Stripe.Refund[]> {
    return await this.find(() => readAll(this.stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 }))) ?? []
  }

  /** Every dispute of a payment, also those that are over. Every failure is `payment.unavailable`. For an unknown payment it can also be empty. */
  listDisputes(paymentIntentId: string): Promise<Stripe.Dispute[]> {
    return this.readNamed(paymentIntentId, () => readAll(this.stripe.disputes.list({ payment_intent: paymentIntentId, limit: 100 })))
  }

  /** Null under the same conditions as with `getIntent`. */
  getDispute(id: string): Promise<Stripe.Dispute | null> {
    return this.find(() => this.stripe.disputes.retrieve(id))
  }

  /**
   * One try to pay, by the id in `latest_charge` of a payment. It is a request of its own, so that a key without the right to read
   * charges can still read payments. Every failure is `payment.unavailable`; `isMissingRight` tells whether the right was the reason.
   */
  getCharge(id: string): Promise<Stripe.Charge> {
    return this.readNamed(id, () => this.stripe.charges.retrieve(id, {}, DETAIL_OPTIONS))
  }

  /** What a charge did to the balance of the Stripe account, with the fee. It needs one more right, and fails like `getCharge`. */
  getBalanceTransaction(id: string): Promise<Stripe.BalanceTransaction> {
    return this.readNamed(id, () => this.stripe.balanceTransactions.retrieve(id, {}, DETAIL_OPTIONS))
  }

  /**
   * Reads one object, or finds that there is none, to see whether the key may do it. Returns what `clockProblemOf` takes. The methods from here to
   * `getAccount` are for `StripeCheck` alone.
   */
  readOne(list: ListName): Promise<number> {
    return this.call(async () => clockLeadOf(await this.stripe[list].list({ limit: 1 })))
  }

  /** A payment that nobody can pay: it has no payment method, and nobody confirms it. Cancel it afterwards. */
  createCheckIntent(amount: number, currency: Currency): Promise<Stripe.PaymentIntent> {
    const params: Stripe.PaymentIntentCreateParams = {
      amount, currency, automatic_payment_methods: { enabled: true }, description: `${this.shopName}, a check of the settings`, metadata: { purpose: CHECK_PURPOSE },
      // As with an order, to see that the account takes it.
      statement_descriptor_suffix: statementSuffixOf('100001'),
    }
    return this.call(() => this.stripe.paymentIntents.create(params, { idempotencyKey: `check-${crypto.randomUUID()}` }))
  }

  /** Reads a payment as the browser of the customer does. Only the publishable key of the same account can. */
  getIntentAsCustomer(id: string, clientSecret: string): Promise<Stripe.PaymentIntent> {
    return this.call(() => this.stripe.paymentIntents.retrieve(id, { client_secret: clientSecret }, { apiKey: this.publishableKey }))
  }

  listWebhookEndpoints(): Promise<Stripe.WebhookEndpoint[]> {
    return this.call(() => readAll(this.stripe.webhookEndpoints.list({ limit: 100 })))
  }

  listPaymentMethodDomains(host: string): Promise<Stripe.PaymentMethodDomain[]> {
    return this.call(() => readAll(this.stripe.paymentMethodDomains.list({ domain_name: host, limit: 100 })))
  }

  /** The account of the key. */
  getAccount(): Promise<Stripe.Account> {
    return this.call(() => this.stripe.accounts.retrieveCurrent())
  }

  /**
   * Shows `use` every event of these types since then, in no certain order. Stripe keeps them for 30 days. It needs the right to read events, and
   * fails like `getCharge`. Returns what `clockProblemOf` takes.
   */
  forEachEvent(types: readonly string[], since: Date, use: (event: Stripe.Event) => void): Promise<number> {
    return this.call(async () => {
      const created = { gte: Math.floor(since.getTime() / 1_000) }
      const list = this.stripe.events.list({ types: [...types], created, limit: 100 })
      const clockLead = clockLeadOf(await list)
      for await (const event of list) use(event)
      return clockLead
    })
  }

  /**
   * Reads an event of the webhook. Null when the signature is wrong or too old, so when it is not from Stripe. An endpoint with the payload style
   * Thin sends notifications instead, with `v2.core.event` as `object`. They say only that something happened, and the shop does not handle them.
   */
  readEvent(body: Buffer, signature: string): Stripe.Event | Stripe.V2.Core.EventNotification | null {
    try {
      return this.stripe.webhooks.constructEvent(body, signature, this.webhookSecret)
    } catch (error) {
      if (error instanceof Stripe.errors.StripeSignatureVerificationError) return null
      // The signature was right. This throws again for everything that is not a thin event.
      return this.stripe.parseEventNotification(body, signature, this.webhookSecret)
    }
  }

  private async find<T>(request: () => Promise<T>): Promise<T | null> {
    try {
      return await this.call(request)
    } catch (error) {
      if (!(error instanceof StripeRefusal)) throw error
      if (error.code === 'resource_missing') return null
      throw Errors.paymentUnavailable(error)
    }
  }

  /** For an id that came from Stripe itself. So "not there" is no case that a caller could handle, but a fault like no answer. */
  private async readNamed<T>(id: string, request: () => Promise<T>): Promise<T> {
    const found = await this.find(request)
    if (!found) throw Errors.paymentUnavailable(`Stripe named ${id}, but does not know it`)
    return found
  }

  private async call<T>(request: () => Promise<T>): Promise<T> {
    try {
      return await request()
    } catch (error) {
      if (error instanceof Stripe.errors.StripeInvalidRequestError || error instanceof Stripe.errors.StripeCardError) {
        throw new StripeRefusal(error)
      }
      // No connection, a limit, an error at Stripe, or a wrong key. The cause goes to the log.
      throw Errors.paymentUnavailable(error)
    }
  }
}
