import { setTimeout as sleep } from 'node:timers/promises'
import type { Currency } from '@webshop/shared'
import { isLocal } from '../../settings/server.ts'
import { isLive } from '../../settings/stripe.ts'
import { HANDLED_EVENTS } from './payment.service.ts'
import { clockProblemOf, stripeProblemOf, wordsOf, type ListName, type StripeGateway, type StripeProblem } from './stripe.gateway.ts'
import type { StripeStatus } from './stripeStatus.ts'

export interface CheckLine {
  name: string
  result: 'ok' | 'problem' | 'notChecked'
  text: string
}
/** What became of the event about the payment of the check. */
type Arrival = 'arrived' | 'thin' | 'nothing' | 'notTried'

/** In the smallest unit, so it is 500 HUF or JPY 50,000. Above the least that Stripe takes, for every currency of the shop. */
const AMOUNT = 50_000
const ARRIVAL_TIME = 30_000
const POLL_INTERVAL = 500

/** What Stripe allows for the shortened descriptor. The rest of the 22 characters is for `statementSuffixOf`. */
const MAX_SHORT_NAME = 10

/** What a restricted key has to read, with the name of the right in the Stripe Dashboard. Without the first one, the shop cannot work. */
const RIGHTS: { list: ListName; right: string; name: string; loss: string }[] = [
  { list: 'paymentIntents', right: 'Payment Intents', name: 'Read payments', loss: 'Nobody can pay.' },
  { list: 'charges', right: 'Charges and Refunds', name: 'Read charges', loss: 'Orders do not show how they were paid.' },
  { list: 'refunds', right: 'Charges and Refunds', name: 'Read refunds', loss: 'Nothing can be paid back.' },
  { list: 'disputes', right: 'Disputes', name: 'Read disputes', loss: 'The shop does not hear of a dispute.' },
  { list: 'balanceTransactions', right: 'Balance', name: 'Read fees', loss: 'Admins do not see the fee of Stripe.' },
  { list: 'events', right: 'Events', name: 'Read events', loss: 'The shop does not find what the webhook did not bring.' },
]
/** Without Link, which `PaymentForm` never shows. */
const WALLETS = { apple_pay: 'Apple Pay', google_pay: 'Google Pay', paypal: 'PayPal', amazon_pay: 'Amazon Pay', klarna: 'Klarna' } as const

/**
 * Finds out whether Stripe is set up right for this shop. It is safe with live keys: all it writes at Stripe is one payment that nobody can pay,
 * because it gets no payment method and is never confirmed, and the cancel of it. Each line is told as soon as it is known. No line holds a key, a
 * secret or a message of Stripe, which can repeat a part of the key.
 */
export class StripeCheck {
  private readonly gateway: StripeGateway
  private readonly stripeStatus: StripeStatus
  private readonly secretKey: string
  private readonly publicUrl: URL
  private readonly currency: Currency
  private readonly arrivalTime: number

  constructor(parts: { gateway: StripeGateway; stripeStatus: StripeStatus; secretKey: string; publicUrl: URL; currency: Currency; arrivalTime?: number }) {
    this.gateway = parts.gateway
    this.stripeStatus = parts.stripeStatus
    this.secretKey = parts.secretKey
    this.publicUrl = parts.publicUrl
    this.currency = parts.currency
    this.arrivalTime = parts.arrivalTime ?? ARRIVAL_TIME
  }

  async *run(): AsyncGenerator<CheckLine, void> {
    const key = await this.checkKey()
    yield key
    if (key.result === 'problem') return
    yield await this.checkClock()
    for (const right of RIGHTS) yield await this.checkRight(right)

    const { refused } = await this.stripeStatus.read()
    const paymentId = yield* this.tryPayment()
    const arrival = paymentId ? await this.waitForEvent(paymentId, refused?.at) : 'notTried'
    yield this.tellArrival(arrival)
    yield await this.checkEndpoint(arrival)
    yield await this.checkDomain()
    yield await this.checkAccount()
  }

  private async checkKey(): Promise<CheckLine> {
    const name = 'Secret key'
    const { problem } = await attempt(() => this.gateway.readOne('paymentIntents'))
    if (problem?.type === 'StripeAuthenticationError') {
      return { name, result: 'problem', text: `Stripe does not accept STRIPE_SECRET_KEY (${wordsOf(problem)}). Copy it again from the Stripe Dashboard.` }
    }
    // A right that is missing is told below. Then the key is a real one.
    if (problem && !isRefusedRight(problem)) return { name, result: 'problem', text: `Stripe did not answer as expected (${wordsOf(problem)}). Try again later.` }
    const kind = this.secretKey.startsWith('sk_') ? 'A secret key, which may do everything. A restricted key is safer.' : 'A restricted key.'
    return { name, result: 'ok', text: `${kind} It is for ${modeOf(isLive(this.secretKey))} mode.` }
  }

  private async checkClock(): Promise<CheckLine> {
    const name = 'Clock'
    const { value: lead, problem } = await attempt(() => this.gateway.readOne('paymentIntents'))
    if (lead === undefined) return unread(name, problem, 'Payment Intents', 'Whether the clock of this server is right is not known.')
    const wrong = clockProblemOf(lead)
    return wrong
      ? { name, result: 'problem', text: `${wrong} The webhook can refuse every event, and the shop does not look for those that got lost.` }
      : { name, result: 'ok', text: 'The clock of this server is right.' }
  }

  private async checkRight({ list, right, name, loss }: (typeof RIGHTS)[number]): Promise<CheckLine> {
    const { problem } = await attempt(() => this.gateway.readOne(list))
    if (!problem) return { name, result: 'ok', text: 'The key may do this.' }
    return isRefusedRight(problem) && list === 'paymentIntents'
      ? { name, result: 'problem', text: `The key lacks the right "${right}". ${loss}` }
      : unread(name, problem, right, loss)
  }

  /** Returns the id of the payment once it is canceled, which is what Stripe reports to the webhook. */
  private async *tryPayment(): AsyncGenerator<CheckLine, string | null> {
    const name = 'Open a payment'
    const { value: payment, problem } = await attempt(() => this.gateway.createCheckIntent(AMOUNT, this.currency))
    if (!payment) {
      yield { name, result: 'problem', text: `Stripe did not open one (${wordsOf(problem)}), so nobody can pay.` }
      return null
    }
    const { id, client_secret: clientSecret, livemode, payment_method_types: methods } = payment
    let cancel: CheckLine
    try {
      // First of all the id: when the command is stopped, somebody can find the payment.
      yield livemode === isLive(this.secretKey)
        ? { name, result: 'ok', text: `${id}, in ${modeOf(livemode)} mode. It charges nobody. Stripe names these payment methods: ${methods.join(', ')}.` }
        : { name, result: 'problem', text: `${id} charges nobody. It is in ${modeOf(livemode)} mode, but the key looks like one for ${modeOf(!livemode)} mode.` }
      yield await this.checkSameAccount(id, clientSecret ?? '')
    } finally {
      cancel = await this.cancel(id)
    }
    yield cancel
    return cancel.result === 'ok' ? id : null
  }

  private async checkSameAccount(id: string, clientSecret: string): Promise<CheckLine> {
    const name = 'Publishable key'
    const { problem } = await attempt(() => this.gateway.getIntentAsCustomer(id, clientSecret))
    if (!problem) return { name, result: 'ok', text: 'It belongs to the same account as the secret key.' }
    return { name, result: 'problem', text: `It cannot read this payment (${wordsOf(problem)}). STRIPE_PUBLISHABLE_KEY has to be of the same account and mode as STRIPE_SECRET_KEY.` }
  }

  private async cancel(id: string): Promise<CheckLine> {
    const name = 'Cancel the payment'
    const { value, problem } = await attempt(() => this.gateway.cancelIntent(id, 'shop'))
    if (value?.status === 'canceled') return { name, result: 'ok', text: `${id} is canceled.` }
    const reason = problem ? ` (${wordsOf(problem)})` : ''
    return { name, result: 'problem', text: `${id} could not be canceled${reason}. Nobody confirmed it, so it charges nobody. Cancel it in the Stripe Dashboard.` }
  }

  /** An endpoint for thin events can stand next to a right one, so a refusal does not end the wait. The time of the refusal before tells whether it is a new one. */
  private async waitForEvent(paymentId: string, refusedBefore: Date | undefined): Promise<Arrival> {
    for (const deadline = Date.now() + this.arrivalTime; ; await sleep(POLL_INTERVAL)) {
      const { check, refused } = await this.stripeStatus.read()
      if (check?.paymentIntentId === paymentId) return 'arrived'
      if (Date.now() < deadline) continue
      return refused?.reason === 'thin' && refused.at.getTime() !== refusedBefore?.getTime() ? 'thin' : 'nothing'
    }
  }

  private tellArrival(arrival: Arrival): CheckLine {
    const name = 'Event of the payment'
    const time = `${this.arrivalTime / 1_000} seconds`
    if (arrival === 'arrived') return { name, result: 'ok', text: 'The webhook of the shop got it.' }
    if (arrival === 'notTried') return { name, result: 'notChecked', text: 'There was no payment that was opened and canceled, so there is no event to wait for.' }
    if (arrival === 'thin') return { name, result: 'problem', text: 'It came with the payload style Thin, which the shop cannot read. Make the endpoint again, with the payload style Snapshot.' }
    if (isLocal(this.publicUrl)) {
      return {
        name, result: 'notChecked',
        text: `Nothing arrived within ${time}. PUBLIC_URL is a local address, which Stripe reaches only with "stripe listen". Without it, refunds and disputes from the Dashboard take up to 15 minutes.`,
      }
    }
    return {
      name, result: 'problem',
      text: `Nothing arrived within ${time}. Either the shop does not run at PUBLIC_URL, or the endpoint, its events or STRIPE_WEBHOOK_SECRET are wrong. `
        + 'With a wrong secret, the log of the server has a line for each call that it refused.',
    }
  }

  private async checkEndpoint(arrival: Arrival): Promise<CheckLine> {
    const name = 'Webhook endpoint'
    if (isLocal(this.publicUrl)) return localAddress(name)
    const { value: endpoints, problem } = await attempt(() => this.gateway.listWebhookEndpoints())
    if (!endpoints) return unread(name, problem, 'Webhook Endpoints', 'The event above says more anyway.')
    const url = new URL('/api/webhooks/stripe', this.publicUrl).href
    const missing = endpoints.filter((endpoint) => endpoint.url === url && endpoint.status === 'enabled')
      .map(({ enabled_events: enabled }) => HANDLED_EVENTS.filter((type) => !enabled.includes('*') && !enabled.includes(type)))
      .sort((a, b) => a.length - b.length)[0]
    if (missing?.length === 0) return { name, result: 'ok', text: `${url} gets all ${HANDLED_EVENTS.length} events.` }
    if (missing) return { name, result: 'problem', text: `${url} does not get these events: ${missing.join(', ')}. Add them in the Stripe Dashboard.` }
    if (arrival === 'arrived') return { name, result: 'ok', text: `The list of Stripe has none for ${url}, but the event arrived. Look in the Stripe Dashboard whether it gets all ${HANDLED_EVENTS.length} events.` }
    const isOff = endpoints.some((endpoint) => endpoint.url === url)
    return { name, result: 'problem', text: isOff ? `${url} is switched off. Switch it on in the Stripe Dashboard.` : `Stripe has none for ${url}. Add it in the Stripe Dashboard.` }
  }

  private async checkDomain(): Promise<CheckLine> {
    const name = 'Domain for wallets'
    if (isLocal(this.publicUrl)) return localAddress(name)
    const { hostname } = this.publicUrl
    const { value: domains, problem } = await attempt(() => this.gateway.listPaymentMethodDomains(hostname))
    if (!domains) return unread(name, problem, 'Payment Method Domains', 'Whether customers see Apple Pay and Google Pay is not known.')
    const domain = domains.find(({ enabled }) => enabled)
    if (!domain) {
      return { name, result: 'problem', text: `${hostname} is ${domains.length ? 'switched off' : 'not registered'}. Without it, customers do not see Apple Pay and Google Pay.` }
    }
    // Stripe leaves out a way to pay that an account cannot have.
    const states: Partial<Pick<typeof domain, keyof typeof WALLETS>> = domain
    const inactive = (Object.keys(WALLETS) as (keyof typeof WALLETS)[]).filter((method) => states[method]?.status === 'inactive').map((method) => WALLETS[method])
    return { name, result: 'ok', text: `${hostname} is registered.${inactive.length ? ` Not active there: ${inactive.join(', ')}.` : ''}` }
  }

  private async checkAccount(): Promise<CheckLine> {
    const name = 'Account'
    const { value: account, problem } = await attempt(() => this.gateway.getAccount())
    if (!account) return unread(name, problem, 'Account', 'Look in the Stripe Dashboard whether it can take payments and pay out.')
    const missing = [
      !account.details_submitted && 'Stripe still needs details about your business.',
      !account.charges_enabled && 'It cannot take payments.',
      !account.payouts_enabled && 'It gets no payouts.',
      !account.settings?.payments.statement_descriptor && 'It has no text for the bank statement, and a name that customers do not know leads to disputes.',
    ].filter((text) => text !== false)
    const own = account.default_currency
    const currency = own && own !== this.currency ? ` It counts in ${own.toUpperCase()} and the shop in ${this.currency.toUpperCase()}, so Stripe converts each payment, for a fee.` : ''
    const { payments, card_payments: cards } = account.settings ?? {}
    const isCut = !cards?.statement_descriptor_prefix && (payments?.statement_descriptor?.length ?? 0) > MAX_SHORT_NAME
    const shortName = isCut
      ? ` Its text for the bank statement is longer than ${MAX_SHORT_NAME} characters, and there is no shortened one. Stripe cuts it where the number of the order follows, so set a shortened descriptor in the Stripe Dashboard.`
      : ''
    const notes = `${currency}${shortName}`
    if (missing.length === 0) return { name, result: 'ok', text: `It takes payments and pays out.${notes}` }
    // Payments of the test mode work without all of it.
    return isLive(this.secretKey)
      ? { name, result: 'problem', text: `${missing.join(' ')}${notes}` }
      : { name, result: 'ok', text: `It is ready for tests. Before you take real money: ${missing.join(' ')}${notes}` }
  }
}

/** Either the answer or what Stripe said instead. Every other error is a mistake in the shop, or its database, and is thrown. */
async function attempt<T>(request: () => Promise<T>): Promise<{ value: T; problem?: undefined } | { value?: undefined; problem: StripeProblem }> {
  try {
    return { value: await request() }
  } catch (error) {
    const problem = stripeProblemOf(error)
    if (!problem) throw error
    return { problem }
  }
}

const modeOf = (isLiveMode: boolean): string => (isLiveMode ? 'live' : 'test')
const isRefusedRight = ({ type }: StripeProblem): boolean => type === 'StripePermissionError'

const localAddress = (name: string): CheckLine => ({ name, result: 'notChecked', text: 'PUBLIC_URL is a local address, which Stripe cannot reach.' })

function unread(name: string, problem: StripeProblem, right: string, loss: string): CheckLine {
  return isRefusedRight(problem)
    ? { name, result: 'notChecked', text: `The key lacks the right "${right}" (read). ${loss}` }
    : { name, result: 'problem', text: `Stripe did not tell it (${wordsOf(problem)}).` }
}
