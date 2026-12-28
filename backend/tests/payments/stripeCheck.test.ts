import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Config } from '../../src/config.ts'
import { HANDLED_EVENTS } from '../../src/services/payments/payment.service.ts'
import { StripeCheck, type CheckLine } from '../../src/services/payments/stripeCheck.ts'
import { StripeGateway } from '../../src/services/payments/stripe.gateway.ts'
import { runCommand as run } from '../support/command.ts'
import { TestShop } from '../support/shop.ts'
import { WEBHOOK_SECRET } from '../support/stripeStandIn.ts'

let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open()
})
afterAll(() => shop[Symbol.asyncDispose]())

const PUBLIC_URL = new URL('https://shop.example')
const ENDPOINT = 'https://shop.example/api/webhooks/stripe'
const ACTIVE = { status: 'active' }
const DOMAIN = { domain_name: 'shop.example', enabled: true, apple_pay: ACTIVE, google_pay: ACTIVE, link: ACTIVE, paypal: ACTIVE }
const ACCOUNT = { details_submitted: true, charges_enabled: true, payouts_enabled: true, default_currency: 'eur', settings: { payments: { statement_descriptor: 'WEBSHOP' } } }
/** Every line that a test of this file has seen. */
const output: string[] = []

beforeEach(async () => {
  const { stripe, database } = shop
  stripe.failing.clear()
  stripe.requests.length = stripe.inputs.length = 0
  Object.assign(stripe, { isDown: false, downStatus: 500, downMessage: 'Out of order', account: ACCOUNT, publishableKey: /^pk_(test|live)_stand_in$/, beforeAnswer: null, clockLead: 0 })
  stripe.webhookEndpoints.splice(0, Infinity, { url: ENDPOINT, status: 'enabled', enabled_events: [...HANDLED_EVENTS] })
  stripe.paymentMethodDomains.splice(0, Infinity, DOMAIN)
  await database.stripeStatus.deleteMany({})
})

/** Stripe sends this as soon as a payment is canceled. Returns when the webhook has answered. */
const onCancel = (send: (intent: object) => Promise<unknown>) => {
  shop.stripe.beforeAnswer = async (request) => {
    const [, id] = /^POST \/v1\/payment_intents\/(\w+)\/cancel$/.exec(request) ?? []
    if (id) await send(shop.stripe.intents.get(id) ?? {})
  }
}
const sendCanceled = (intent: object) => shop.stripe.sendEvent(shop.url, 'payment_intent.canceled', intent)

const createCheck = ({ publicUrl = PUBLIC_URL, keys = {} }: { publicUrl?: URL; keys?: Partial<Config['stripe']> } = {}) => {
  const stripe = { ...shop.config.stripe, ...keys }
  return new StripeCheck({
    gateway: new StripeGateway(stripe, 'Webshop'), stripeStatus: shop.services.stripeStatus, secretKey: stripe.secretKey, publicUrl, currency: 'eur', arrivalTime: 1_000,
  })
}
const check = async (options?: Parameters<typeof createCheck>[0]) => {
  const lines: CheckLine[] = []
  for await (const line of createCheck(options).run()) lines.push(line)
  output.push(...lines.map(({ text }) => text))
  const names = (result: CheckLine['result']) => lines.filter((line) => line.result === result).map(({ name }) => name)
  return { lines, problems: names('problem'), notChecked: names('notChecked'), textOf: (name: string) => lines.find((line) => line.name === name)?.text ?? '' }
}
const checkPayments = () => [...shop.stripe.intents.values()].filter(({ metadata }) => metadata.purpose === 'check-stripe')

describe('check-stripe', () => {
  it('finds nothing wrong when all is right, and leaves no open payment behind', async () => {
    onCancel(sendCanceled)
    const { lines, problems, notChecked, textOf } = await check()
    expect([problems, notChecked]).toEqual([[], []])
    expect(lines.map(({ name }) => name)).toEqual([
      'Secret key', 'Clock', 'Read payments', 'Read charges', 'Read refunds', 'Read disputes', 'Read fees', 'Read events', 'Open a payment', 'Publishable key', 'Cancel the payment',
      'Event of the payment', 'Webhook endpoint', 'Domain for wallets', 'Account',
    ])
    const [payment] = checkPayments().slice(-1)
    expect(payment).toMatchObject({ status: 'canceled', metadata: { purpose: 'check-stripe' } })
    expect(payment?.metadata.orderId).toBeUndefined()
    expect(textOf('Open a payment')).toContain(`${payment?.id}, in test mode. It charges nobody. Stripe names these payment methods: card, link.`)
  })

  it('writes one payment and its cancel at Stripe, also with live keys, and nothing that confirms or captures', async () => {
    onCancel(sendCanceled)
    const { lines, problems, textOf } = await check({ keys: { secretKey: 'rk_live_stand_in', publishableKey: 'pk_live_stand_in' } })
    expect(problems).toEqual([])
    expect(textOf('Secret key')).toContain('A restricted key. It is for live mode.')
    expect(textOf('Open a payment')).toContain('in live mode')
    const id = checkPayments().at(-1)?.id
    expect(shop.stripe.requests.filter((request) => !request.startsWith('GET '))).toEqual(['POST /v1/payment_intents', `POST /v1/payment_intents/${id}/cancel`])
    expect(checkPayments().at(-1)?.statement_descriptor_suffix).toBe('NO 100001')
    expect(decodeURIComponent(shop.stripe.inputs.join())).not.toMatch(/confirm|capture|payment_method=|orderId/)
    expect(lines).toHaveLength(15)
  })

  it('stops when Stripe does not take the key, or does not answer', async () => {
    Object.assign(shop.stripe, { isDown: true, downStatus: 401, downMessage: 'Invalid API Key provided: sk_test_stand_in' })
    expect((await check()).lines).toMatchObject([{ name: 'Secret key', result: 'problem', text: expect.stringContaining('STRIPE_SECRET_KEY') as string }])
    Object.assign(shop.stripe, { downStatus: 500 })
    expect((await check()).lines).toMatchObject([{ name: 'Secret key', result: 'problem', text: expect.stringContaining('Try again later') as string }])
    expect(shop.stripe.inputs).toEqual([])
  })

  it('finds a clock that is further off than the webhook allows', async () => {
    onCancel(sendCanceled)
    shop.stripe.clockLead = -4 * 60_000
    expect((await check()).problems).toEqual([])
    shop.stripe.clockLead = -10 * 60_000
    const { problems, textOf } = await check()
    expect(problems).toEqual(['Clock'])
    expect(textOf('Clock')).toContain('The clock of this server is 10 minutes ahead of that of Stripe')
  })

  it('names each right that the key lacks and what the shop loses, which is no problem', async () => {
    onCancel(sendCanceled)
    for (const resource of ['charges', 'refunds', 'disputes', 'balance_transactions', 'events', 'webhook_endpoints', 'payment_method_domains', 'account']) shop.stripe.failing.set(resource, 403)
    const { problems, notChecked, textOf } = await check()
    expect(problems).toEqual([])
    expect(notChecked).toEqual(['Read charges', 'Read refunds', 'Read disputes', 'Read fees', 'Read events', 'Webhook endpoint', 'Domain for wallets', 'Account'])
    const rights = ['Charges and Refunds', 'Charges and Refunds', 'Disputes', 'Balance', 'Events', 'Webhook Endpoints', 'Payment Method Domains', 'Account']
    expect(notChecked.map((name) => /lacks the right "([^"]+)" \(read\)/.exec(textOf(name))?.[1])).toEqual(rights)
  })

  it('says that nobody can pay when the key may not do that', async () => {
    shop.stripe.failing.set('payment_intents', 403)
    const { problems, textOf } = await check()
    expect(problems).toEqual(['Read payments', 'Open a payment'])
    expect(textOf('Open a payment')).toContain('StripePermissionError')
    expect(textOf('Event of the payment')).toContain('no event to wait for')
  })

  it('finds a publishable key of another account', async () => {
    onCancel(sendCanceled)
    shop.stripe.publishableKey = /^nobody$/
    const { problems, textOf } = await check()
    expect(problems).toEqual(['Publishable key'])
    expect(textOf('Publishable key')).toContain('StripeInvalidRequestError, resource_missing')
    expect(checkPayments().at(-1)?.status).toBe('canceled')
  })

  it('names the payment first, and says that it charges nobody when it cannot be canceled', async () => {
    shop.stripe.beforeAnswer = (request) => {
      if (request === 'POST /v1/payment_intents') shop.stripe.failing.set('payment_intents', 500)
      return Promise.resolve()
    }
    const { lines, problems, textOf } = await check()
    const id = checkPayments().at(-1)?.id ?? ''
    expect(lines.findIndex(({ text }) => text.includes(id))).toBeLessThan(lines.findIndex(({ name }) => name === 'Cancel the payment'))
    expect(problems).toContain('Cancel the payment')
    expect(textOf('Cancel the payment')).toContain(`${id} could not be canceled (StripeAPIError). Nobody confirmed it, so it charges nobody.`)
  })

  it('cancels the payment also when nobody wants to know the rest', async () => {
    for await (const { name } of createCheck().run()) if (name === 'Open a payment') break
    expect(checkPayments().at(-1)?.status).toBe('canceled')
  })
})

describe('the event of the check', () => {
  it('counts although another event is taken right after it', async () => {
    onCancel(async (intent) => {
      await sendCanceled(intent)
      await shop.stripe.sendEvent(shop.url, 'payment_intent.succeeded', { id: 'pi_other', object: 'payment_intent', metadata: {} })
    })
    expect((await check()).problems).toEqual([])
    expect((await shop.services.stripeStatus.read()).accepted?.objectId).toBe('pi_other')
  })

  it('of an earlier check does not count', async () => {
    await sendCanceled({ id: 'pi_earlier', object: 'payment_intent', metadata: { purpose: 'check-stripe' } })
    expect((await check()).problems).toEqual(['Event of the payment'])
  })

  it('that does not arrive is a problem with a public address, and not checked with a local one, like all that needs an address', async () => {
    const { textOf, problems } = await check()
    expect(problems).toEqual(['Event of the payment'])
    expect(textOf('Event of the payment')).toMatch(/PUBLIC_URL.*STRIPE_WEBHOOK_SECRET.*log of the server/)
    const local = await check({ publicUrl: new URL('http://localhost:8080') })
    expect(local.problems).toEqual([])
    expect(local.notChecked).toEqual(['Event of the payment', 'Webhook endpoint', 'Domain for wallets'])
    expect(local.textOf('Event of the payment')).toContain('stripe listen')
  })

  it('that is thin names the payload style, but only when it came during the check', async () => {
    await shop.stripe.sendThinEvent(shop.url, 'v1.payment_intent.canceled')
    expect((await check()).textOf('Event of the payment')).toContain('Nothing arrived')
    onCancel(() => shop.stripe.sendThinEvent(shop.url, 'v1.payment_intent.canceled'))
    const { problems, textOf } = await check()
    expect(problems).toEqual(['Event of the payment'])
    expect(textOf('Event of the payment')).toContain('payload style Snapshot')
    onCancel(async (intent) => {
      await shop.stripe.sendThinEvent(shop.url, 'v1.payment_intent.canceled')
      await sendCanceled(intent)
    })
    expect((await check()).problems).toEqual([])
  })
})

describe('the webhook endpoint', () => {
  const setEndpoints = (...endpoints: { url?: string; status?: string; enabled_events?: string[] }[]) =>
    shop.stripe.webhookEndpoints.splice(0, Infinity, ...endpoints.map((values) => ({ url: ENDPOINT, status: 'enabled', enabled_events: [...HANDLED_EVENTS], ...values })))

  it('may be missing in the list when the event arrived', async () => {
    onCancel(sendCanceled)
    setEndpoints({ url: 'https://other.example/api/webhooks/stripe' })
    const { problems, textOf } = await check()
    expect(problems).toEqual([])
    expect(textOf('Webhook endpoint')).toContain('but the event arrived')
  })

  it.each([
    ['is not there', [], 'Stripe has none for'],
    ['is switched off', [{ status: 'disabled' }], 'is switched off'],
    ['lacks events', [{ enabled_events: HANDLED_EVENTS.slice(0, -2) }], 'charge.dispute.funds_withdrawn, charge.dispute.funds_reinstated'],
  ])('is a problem when it %s', async (_, endpoints, text) => {
    setEndpoints(...endpoints)
    const { problems, textOf } = await check()
    expect(problems).toContain('Webhook endpoint')
    expect(textOf('Webhook endpoint')).toContain(text)
  })

  it('is a problem when it lacks events, although the one of the check arrived', async () => {
    onCancel(sendCanceled)
    setEndpoints({ enabled_events: ['payment_intent.canceled'] })
    expect((await check()).problems).toEqual(['Webhook endpoint'])
  })

  it('is right with all events, also when an old one stands next to it', async () => {
    onCancel(sendCanceled)
    setEndpoints({ status: 'disabled' }, { enabled_events: ['payment_intent.canceled'] }, { enabled_events: ['*'] })
    expect((await check()).problems).toEqual([])
  })
})

describe('the domain and the account', () => {
  it.each([
    ['is not registered', [], 'not registered'], ['is switched off', [{ ...DOMAIN, enabled: false }], 'switched off'],
  ])('a domain that %s is a problem', async (_, domains, text) => {
    onCancel(sendCanceled)
    shop.stripe.paymentMethodDomains.splice(0, Infinity, ...domains)
    const { problems, textOf } = await check()
    expect(problems).toEqual(['Domain for wallets'])
    expect(textOf('Domain for wallets')).toContain(text)
    expect(textOf('Domain for wallets')).toContain('customers do not see Apple Pay and Google Pay.')
  })

  it('a domain names what is not active on it, but not Link, which the payment form never shows', async () => {
    const inactive = { status: 'inactive', status_details: { error_message: 'secret words' } }
    shop.stripe.paymentMethodDomains.splice(0, Infinity, { ...DOMAIN, apple_pay: inactive, link: inactive })
    expect((await check()).textOf('Domain for wallets')).toBe('shop.example is registered. Not active there: Apple Pay.')
  })

  it('an account that is not ready is a problem with live keys, and a note with test keys', async () => {
    onCancel(sendCanceled)
    shop.stripe.account = { details_submitted: false, charges_enabled: false, payouts_enabled: false, default_currency: 'usd', settings: { payments: { statement_descriptor: null } } }
    const live = await check({ keys: { secretKey: 'sk_live_stand_in', publishableKey: 'pk_live_stand_in' } })
    expect(live.problems).toEqual(['Account'])
    expect(live.textOf('Account')).toMatch(/details.*cannot take payments.*no payouts.*bank statement.*USD.*EUR/)
    expect((await check()).problems).toEqual([])
  })

  it.each([
    ['is long and has no shortened one', 'SHOP OF ANNA', null, true], ['is long and has a shortened one', 'SHOP OF ANNA', 'ANNA', false],
    ['has 10 characters', 'ANNAS SHOP', null, false],
  ])('a name on the bank statement that %s', async (_, name, prefix, isCut) => {
    onCancel(sendCanceled)
    shop.stripe.account = { ...ACCOUNT, settings: { payments: { statement_descriptor: name }, card_payments: { statement_descriptor_prefix: prefix } } }
    for (const keys of [{}, { secretKey: 'sk_live_stand_in', publishableKey: 'pk_live_stand_in' }]) {
      const { problems, textOf } = await check({ keys })
      // The payments work all the same.
      expect(problems).toEqual([])
      expect(textOf('Account').includes('set a shortened descriptor')).toBe(isCut)
    }
  })
})

const runCommand = async () => {
  const { code, text } = await run(shop, ['check-stripe'])
  output.push(text)
  return { code, text }
}

describe('the command', () => {
  it('prints a line for each check, and ends with 0 only without a problem', async () => {
    onCancel(sendCanceled)
    const good = await runCommand()
    expect(good.text).toMatch(/^ok {11}Secret key: /)
    expect(good.text).toMatch(/^not checked {2}Webhook endpoint: /m)
    expect(good.text.trim().split('\n')).toHaveLength(15)
    expect(good.code).toBe(0)
    Object.assign(shop.stripe, { isDown: true, downStatus: 401, downMessage: 'Invalid API Key provided: sk_test_stand_in' })
    const bad = await runCommand()
    expect(bad.text).toMatch(/^PROBLEM {6}Secret key: /)
    expect(bad.code).toBe(1)
  })

  it('has never told a secret, an address or the words of Stripe, whatever went wrong', async () => {
    onCancel(sendCanceled)
    // The stand-in repeats the publishable key and the client secret here, as a message of Stripe could.
    shop.stripe.publishableKey = /^nobody$/
    shop.stripe.account = { ...ACCOUNT, details_submitted: false, email: 'owner@example.com' }
    for (const resource of ['charges', 'events', 'webhook_endpoints', 'account']) {
      shop.stripe.failing.set(resource, 400)
      shop.stripe.downMessage = `Invalid request with sk_test_stand_in and ${WEBHOOK_SECRET}`
      await check()
    }
    await runCommand()
    const text = output.join('\n')
    expect(text.length).toBeGreaterThan(1_000)
    expect(text).not.toMatch(/(sk|rk|pk)_(test|live)_\w|whsec_|_secret_|@|Out of order|Invalid (API|request)|No such|secret words/)
  })
})
