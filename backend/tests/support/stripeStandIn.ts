import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import Stripe from 'stripe'

interface Intent {
  id: string
  object: 'payment_intent'
  amount: number
  amount_received: number
  currency: string
  status: string
  client_secret: string
  metadata: Record<string, string>
  last_payment_error: { message: string } | null
  cancellation_reason: string | null
  latest_charge: string | null
  livemode: boolean
  payment_method_types: string[]
  statement_descriptor_suffix: string | null
}

/** One try to pay. */
interface Charge {
  id: string
  object: 'charge'
  amount: number
  amount_captured: number
  /** Counted from the refunds when somebody asks. */
  amount_refunded: number
  currency: string
  status: 'pending' | 'succeeded' | 'failed'
  disputed: boolean
  payment_intent: string
  payment_method_details: { type: string; card?: { brand: string; last4: string }; sepa_debit?: { last4: string } }
  outcome: { risk_level: string }
  receipt_url: string | null
  balance_transaction: string | null
}

interface BalanceTransaction {
  id: string
  object: 'balance_transaction'
  amount: number
  fee: number
  net: number
  currency: string
}

interface Refund {
  id: string
  object: 'refund'
  amount: number
  payment_intent: string
  status: string
  failure_reason: string | null
  metadata: Record<string, string>
}

interface Dispute {
  id: string
  object: 'dispute'
  payment_intent: string
  status: string
  reason: string
  amount: number
  currency: string
  is_charge_refundable: boolean
  evidence_details: { due_by: number | null }
}

interface StripeEvent {
  id: string
  object: 'event'
  type: string
  livemode: boolean
  /** In seconds. */
  created: number
  data: { object: object }
}

interface WebhookEndpoint {
  url: string
  status: string
  enabled_events: string[]
}

export const WEBHOOK_SECRET = 'whsec_stand_in'
/** Also `processing`: Stripe allows it for direct debits, for as long as the bank does. */
const CANCELABLE = ['requires_payment_method', 'requires_confirmation', 'requires_action', 'processing']
/** For euros. */
const MIN_AMOUNT = 50
/** At most 22 characters, one letter at least, and none of the characters that Stripe forbids. */
const STATEMENT_SUFFIX = /^(?=.*[A-Za-z])[^<>\\'"*]{1,22}$/
/** For every payment, so that a test can count with it. */
export const FEE = 113
/** Until when every dispute has to be answered, in seconds as at Stripe. */
export const DISPUTE_DUE_BY = Date.UTC(2027, 0, 15) / 1_000

/**
 * Behaves like the small part of Stripe that the shop uses, with a memory: payments change their state, idempotency keys work, and
 * webhooks carry a real signature. Tests can also make it fail. Whether the shop sends valid requests is checked elsewhere, against
 * Stripe's own `stripe-mock` and a real test account.
 */
export class StripeStandIn {
  readonly intents = new Map<string, Intent>()
  readonly charges = new Map<string, Charge>()
  readonly balanceTransactions = new Map<string, BalanceTransaction>()
  readonly refunds = new Map<string, Refund>()
  readonly disputes = new Map<string, Dispute>()
  /** What Stripe tells when it is asked for its events, the newest first. Also those that no webhook brought. */
  readonly events: StripeEvent[] = []
  /** Every request that arrived, such as "POST /v1/refunds". */
  readonly requests: string[] = []
  /** What was sent with those that change something. */
  readonly inputs: string[] = []
  readonly webhookEndpoints: WebhookEndpoint[] = []
  readonly paymentMethodDomains: { domain_name: string; enabled: boolean; [method: string]: unknown }[] = []
  /** Whose publishable key it is. Another one belongs to another account. */
  publishableKey = /^pk_(test|live)_stand_in$/
  account: Record<string, unknown> = {
    details_submitted: true, charges_enabled: true, payouts_enabled: true, default_currency: 'eur', settings: { payments: { statement_descriptor: 'WEBSHOP' } },
  }
  /** While true, every request fails as if Stripe had an outage. */
  isDown = false
  /** With which status they fail then. 401 and 403 are what a wrong key gets. */
  downStatus = 500
  /** What Stripe says then, and when `failing` is not about a right. */
  downMessage = 'Out of order'
  /** Which kinds of objects cannot be read, such as `charges`, and with which status: 403 for a key without the right, 500 for an outage, 0 for no connection. */
  readonly failing = new Map<string, number>()
  /** Stripe's documentation does not say how it lists the refunds and disputes of a payment that it does not know, so tests try both. */
  unknownPaymentIsEmpty = false
  /** The status that new refunds get. */
  refundStatus = 'succeeded'
  /** When set, refunds are refused with this message. */
  refundRefusal: string | null = null
  /** The status that the refunds of one payment get, by the id of the payment. */
  readonly refundStatusOf = new Map<string, string>()
  /** By how many milliseconds the clock of Stripe is ahead of the one here. */
  clockLead = 0
  /** Runs before an answer is sent, to put something in between. */
  beforeAnswer: ((request: string) => Promise<void>) | null = null
  private readonly answers = new Map<string, { text: string; body: unknown }>()
  private readonly server: Server
  private readonly stripe = new Stripe('sk_test_stand_in')
  private count = 0

  constructor() {
    this.server = createServer((req, res) => void this.answer(req, res))
  }

  async start(port = 0): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(port, '127.0.0.1', resolve))
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise((resolve) => this.server.close(resolve))
  }

  /** What the customer does in the payment form, or what the bank does later. */
  setIntent(id: string, status: 'succeeded' | 'processing' | 'requires_payment_method' | 'canceled', error?: string): Intent {
    const intent = this.intents.get(id)
    if (!intent) throw new Error(`There is no payment ${id}`)
    intent.status = status
    intent.amount_received = status === 'succeeded' ? intent.amount : 0
    intent.last_payment_error = error ? { message: error } : null
    if (status === 'succeeded') this.addCharge(intent, 'succeeded')
    if (status === 'processing') this.addCharge(intent, 'pending')
    if (status === 'requires_payment_method' && error) this.addCharge(intent, 'failed')
    return intent
  }

  /** The last try to pay, to change what Stripe says about it. */
  chargeOf(intentId: string): Charge {
    const charge = this.charges.get(this.intents.get(intentId)?.latest_charge ?? '')
    if (!charge) throw new Error(`Nobody has tried to pay ${intentId}`)
    return charge
  }

  /** What the payment did to the balance, to change what Stripe says about it. */
  balanceTransactionOf(intentId: string): BalanceTransaction {
    const transaction = this.balanceTransactions.get(this.chargeOf(intentId).balance_transaction ?? '')
    if (!transaction) throw new Error(`The payment ${intentId} is not in the balance`)
    return transaction
  }

  /** What the bank of the customer does. Without `details`, it is about the whole payment. */
  setDispute(id: string, intentId: string, status: string, details: Partial<Pick<Dispute, 'amount' | 'currency' | 'is_charge_refundable'>> = {}): Dispute {
    const intent = this.intents.get(intentId)
    if (!intent) throw new Error(`There is no payment ${intentId}`)
    const dispute: Dispute = {
      id, object: 'dispute', payment_intent: intentId, status, reason: 'fraudulent', amount: intent.amount, currency: intent.currency,
      // The bank only asks.
      is_charge_refundable: status.startsWith('warning_'),
      evidence_details: { due_by: status.endsWith('needs_response') ? DISPUTE_DUE_BY : null },
      ...details,
    }
    this.disputes.set(id, dispute)
    return dispute
  }

  /** Something happened at Stripe, and nobody told the shop. */
  addEvent(type: string, object: object, created = new Date()): StripeEvent {
    const event: StripeEvent = { id: `evt_${++this.count}`, object: 'event', type, livemode: false, created: Math.floor(created.getTime() / 1_000), data: { object: structuredClone(object) } }
    this.events.push(event)
    this.events.sort((a, b) => b.created - a.created)
    return event
  }

  /** Sends an event to the webhook of the shop, signed like the real ones. */
  sendEvent(shopUrl: string, type: string, object: object, secret = WEBHOOK_SECRET, created?: Date): Promise<number> {
    return this.deliver(shopUrl, this.addEvent(type, object, created), secret)
  }

  /** What an endpoint with the payload style Thin gets. It is not in the list of events. */
  sendThinEvent(shopUrl: string, type: string, secret = WEBHOOK_SECRET): Promise<number> {
    const related = { id: 'pi_1', type: 'payment_intent', url: '/v1/payment_intents/pi_1' }
    return this.deliver(shopUrl, { id: `evt_${++this.count}`, object: 'v2.core.event', type, created: new Date().toISOString(), livemode: false, related_object: related }, secret)
  }

  /** Sends it once more, as Stripe does when it did not get an answer. */
  async deliver(shopUrl: string, event: object, secret = WEBHOOK_SECRET): Promise<number> {
    const payload = JSON.stringify(event)
    const response = await fetch(new URL('/api/webhooks/stripe', shopUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': this.stripe.webhooks.generateTestHeaderString({ payload, secret }) },
      body: payload,
    })
    return response.status
  }

  /** As if the request had come before, for example from another version of the shop. */
  remember(key: string, text: string, body: unknown): void {
    this.answers.set(key, { text, body: structuredClone(body) })
  }

  /** What the real Stripe does with its idempotency keys after a day. */
  forgetKeys(): void {
    this.answers.clear()
  }

  private async answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let text = ''
    for await (const chunk of req) text += String(chunk)
    const request = `${req.method} ${req.url}`
    this.requests.push(request)
    if (text) this.inputs.push(text)
    const send = (status: number, body: unknown) => {
      // Without this header, the package of Stripe would try again and make the tests slow.
      const date = new Date(Date.now() + this.clockLead).toUTCString()
      res.writeHead(status, { 'content-type': 'application/json', date, 'stripe-should-retry': 'false' }).end(JSON.stringify(body))
    }
    if (this.isDown) return send(this.downStatus, { error: { type: 'api_error', message: this.downMessage } })
    const key = req.headers['idempotency-key']
    const known = typeof key === 'string' && req.method === 'POST' ? this.answers.get(key) : undefined
    if (this.failing.get(new URL(req.url ?? '', 'http://stripe').pathname.split('/')[2] ?? '') === 0) return void req.socket.destroy()
    if (known && known.text !== text) {
      return send(400, { error: { type: 'idempotency_error', message: 'Keys for idempotent requests can only be used with the same parameters they were first used with.' } })
    }
    const [status, body] = known ? [200, known.body] : this.handle(req.method ?? '', req.url ?? '', new URLSearchParams(text), req.headers.authorization)
    if (typeof key === 'string' && status === 200) this.answers.set(key, { text, body: structuredClone(body) })
    // As it is now, even if something changes while the answer is held back.
    const copy = structuredClone(body)
    await this.beforeAnswer?.(request)
    send(status, copy)
  }

  /** A debit that the bank worked on ends as the charge that it was. Everything else is a new try. */
  private addCharge(intent: Intent, status: Charge['status']): void {
    const last = this.charges.get(intent.latest_charge ?? '')
    // The same news twice.
    if (last?.status === status && status !== 'failed') return
    const isDebit = status === 'pending' || last?.status === 'pending'
    const charge: Charge = {
      id: last?.status === 'pending' ? last.id : `ch_${++this.count}`, object: 'charge', amount: intent.amount, amount_captured: status === 'failed' ? 0 : intent.amount,
      amount_refunded: 0, currency: intent.currency, status, disputed: false, payment_intent: intent.id,
      payment_method_details: isDebit ? { type: 'sepa_debit', sepa_debit: { last4: '3000' } } : { type: 'card', card: { brand: 'visa', last4: '4242' } },
      outcome: { risk_level: isDebit ? 'not_assessed' : 'normal' },
      receipt_url: status === 'succeeded' ? `https://pay.stripe.com/receipts/${intent.id}` : null,
      balance_transaction: null,
    }
    if (status === 'succeeded') {
      const transaction: BalanceTransaction = {
        id: `txn_${++this.count}`, object: 'balance_transaction', amount: intent.amount, fee: FEE, net: intent.amount - FEE, currency: intent.currency,
      }
      this.balanceTransactions.set(transaction.id, transaction)
      charge.balance_transaction = transaction.id
    }
    this.charges.set(charge.id, charge)
    intent.latest_charge = charge.id
  }

  /** Those that did not fail. */
  private refundsOf(intentId: string): Refund[] {
    return [...this.refunds.values()].filter((refund) => refund.payment_intent === intentId && !['failed', 'canceled'].includes(refund.status))
  }

  private handle(method: string, url: string, input: URLSearchParams, authorization = ''): [number, unknown] {
    const refuse = (message: string, status = 400, code?: string): [number, unknown] => [status, { error: { type: 'invalid_request_error', message, code } }]
    const metadata = Object.fromEntries([...input].flatMap(([name, value]) => (name.startsWith('metadata[') ? [[name.slice(9, -1), value]] : [])))
    const { pathname, searchParams } = new URL(url, 'http://stripe')
    const [, , resource = '', id = '', action] = pathname.split('/')
    const failure = this.failing.get(resource)
    if (failure === 403) return refuse('The provided key does not have the required permissions for this endpoint.', failure)
    if (failure === 404) return refuse('No such object', failure, 'resource_missing')
    if (failure) return refuse(this.downMessage, failure)
    // As at Stripe, the keys of one mode know nothing of the other.
    const isLive = authorization.includes('_live_')
    const isHidden = (intentId: string | null | undefined): boolean => (this.intents.get(intentId ?? '')?.livemode ?? isLive) !== isLive
    const list = (data: object[]): [number, unknown] => [200, { object: 'list', url: `/v1/${resource}`, has_more: false, data }]

    if (resource === 'webhook_endpoints') return list(this.webhookEndpoints)
    if (resource === 'payment_method_domains') return list(this.paymentMethodDomains.filter((domain) => domain.domain_name === searchParams.get('domain_name')))
    if (resource === 'account') return [200, { object: 'account', id: 'acct_1', ...this.account }]

    if (resource === 'payment_intents') {
      if (method === 'GET' && !id) return list([...this.intents.values()].slice(0, 1))
      if (method === 'POST' && !id) {
        if (Number(input.get('amount')) < MIN_AMOUNT) return refuse('Amount must be at least €0.50 eur', 400, 'amount_too_small')
        const suffix = input.get('statement_descriptor_suffix')
        if (suffix !== null && !STATEMENT_SUFFIX.test(suffix)) return refuse('The statement descriptor suffix is not valid.')
        const intentId = `pi_${++this.count}`
        const intent: Intent = {
          id: intentId, object: 'payment_intent', amount: Number(input.get('amount')), amount_received: 0, currency: input.get('currency') ?? '',
          status: 'requires_payment_method', client_secret: `${intentId}_secret_${this.count}`, metadata, last_payment_error: null,
          cancellation_reason: null, latest_charge: null, livemode: isLive, payment_method_types: ['card', 'link'],
          statement_descriptor_suffix: suffix,
        }
        this.intents.set(intentId, intent)
        return [200, intent]
      }
      const intent = this.intents.get(id)
      if (!intent || isHidden(id)) return refuse('No such payment_intent', 404, 'resource_missing')
      const [, publishableKey] = /^Bearer (pk_.*)/.exec(authorization) ?? []
      if (publishableKey && !(this.publishableKey.test(publishableKey) && searchParams.get('client_secret') === intent.client_secret)) {
        return refuse(`No such payment_intent for ${publishableKey} and ${searchParams.get('client_secret')}`, 404, 'resource_missing')
      }
      if (action === 'cancel') {
        if (!CANCELABLE.includes(intent.status)) return refuse(`You cannot cancel this PaymentIntent because it has a status of ${intent.status}.`)
        intent.status = 'canceled'
        intent.cancellation_reason = input.get('cancellation_reason')
      }
      return [200, intent]
    }

    if (resource === 'charges') {
      if (!id) return list([...this.charges.values()].slice(0, 1))
      const charge = this.charges.get(id)
      if (!charge) return refuse('No such charge', 404, 'resource_missing')
      return [200, { ...charge, amount_refunded: this.refundsOf(charge.payment_intent).reduce((sum, { amount }) => sum + amount, 0) }]
    }
    if (resource === 'balance_transactions') {
      if (!id) return list([...this.balanceTransactions.values()].slice(0, 1))
      const transaction = this.balanceTransactions.get(id)
      return transaction ? [200, transaction] : refuse('No such balance_transaction', 404, 'resource_missing')
    }

    const listedFor = searchParams.get('payment_intent')
    if (['refunds', 'disputes'].includes(resource) && !id && listedFor && !this.intents.has(listedFor) && !this.unknownPaymentIsEmpty) {
      return refuse('No such payment_intent', 404, 'resource_missing')
    }
    if (resource === 'refunds') {
      if (method === 'POST') {
        const intent = this.intents.get(input.get('payment_intent') ?? '')
        if (isHidden(intent?.id)) return refuse('No such payment_intent', 404, 'resource_missing')
        if (this.refundRefusal) return refuse(this.refundRefusal)
        if (intent?.status !== 'succeeded') return refuse('This PaymentIntent does not have a successful charge to refund.')
        const isDisputed = [...this.disputes.values()].some((dispute) =>
          dispute.payment_intent === intent.id && !dispute.is_charge_refundable && !['won', 'warning_closed'].includes(dispute.status))
        if (isDisputed) return refuse('The charge has been charged back.', 400, 'charge_disputed')
        const rest = this.refundsOf(intent.id).reduce((left, { amount }) => left - amount, intent.amount)
        if (Number(input.get('amount')) > rest) return refuse('Refund amount is greater than unrefunded amount on charge.')
        const refund: Refund = {
          id: `re_${++this.count}`, object: 'refund', amount: Number(input.get('amount')), payment_intent: intent.id,
          status: this.refundStatusOf.get(intent.id) ?? this.refundStatus, failure_reason: null, metadata,
        }
        this.refunds.set(refund.id, refund)
        return [200, refund]
      }
      if (!id) {
        const data = [...this.refunds.values()].filter((refund) => refund.payment_intent === listedFor)
        return [200, { object: 'list', url: '/v1/refunds', has_more: false, data }]
      }
      const refund = this.refunds.get(id)
      return refund && !isHidden(refund.payment_intent) ? [200, refund] : refuse('No such refund', 404, 'resource_missing')
    }
    if (resource === 'events') {
      const types = [...searchParams].filter(([name]) => name.startsWith('types[')).map(([, type]) => type)
      const since = Number(searchParams.get('created[gte]'))
      const paymentOf = (object: object): unknown => ('payment_intent' in object ? object.payment_intent : 'id' in object ? object.id : null)
      const all = this.events.filter(({ type, created, data }) => types.includes(type) && created >= since && !isHidden(String(paymentOf(data.object))))
      const start = all.findIndex((event) => event.id === searchParams.get('starting_after')) + 1
      const end = start + Number(searchParams.get('limit') ?? 10)
      return [200, { object: 'list', url: '/v1/events', has_more: end < all.length, data: all.slice(start, end) }]
    }
    if (resource === 'disputes' && !id) {
      const data = [...this.disputes.values()].filter((dispute) => dispute.payment_intent === listedFor)
      return [200, { object: 'list', url: '/v1/disputes', has_more: false, data }]
    }
    if (resource === 'disputes') {
      const dispute = this.disputes.get(id)
      return dispute && !isHidden(dispute.payment_intent) ? [200, dispute] : refuse('No such dispute', 404, 'resource_missing')
    }
    return refuse('Unrecognized request URL', 404)
  }
}
