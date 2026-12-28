import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { api, MAX_POLICY_LENGTH, type OrderPoliciesDTO } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import type Stripe from 'stripe'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/app.ts'
import { createLog } from '../../src/log.ts'
import { HANDLED_EVENTS } from '../../src/services/payments/payment.service.ts'
import { createServices } from '../../src/services.ts'
import { openFakeServer } from '../support/mailServer.ts'
import { ADDRESS, PASSWORD, TestShop } from '../support/shop.ts'
import { DISPUTE_DUE_BY } from '../support/stripeStandIn.ts'

let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open()
})
afterAll(() => shop[Symbol.asyncDispose]())
beforeEach(() => {
  Object.assign(shop.stripe, { isDown: false, downStatus: 500, refundStatus: 'succeeded', refundRefusal: null, beforeAnswer: null })
})

const statusOf = async (id: string) => (await shop.services.store.get(new ObjectId(id))).status
const expire = (id: string) => shop.database.orders.updateOne({ _id: new ObjectId(id) }, { $set: { reservedUntil: new Date(0) } })

describe('paying', () => {
  it('charges the total of the order and marks it as paid when Stripe says so', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ price: 2_500, stock: 5 })
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: product.id, quantity: 2 }])
    expect(order).toMatchObject({ status: 'pendingPayment', totals: { items: 5_000, shipping: 990, total: 5_990 } })
    expect(shop.stripe.intents.get(intentId)).toMatchObject({ amount: 5_990, currency: 'eur', metadata: { orderId: order.id } })

    await shop.pay(intentId)
    const { data } = await customer.call(api.orders.get, { params: { id: order.id } })
    expect(data).toMatchObject({ status: 'paid', reservedUntil: null })
    expect(data.paidAt).not.toBeNull()
    expect(await shop.stockOf(product.id)).toBe(3)
    expect(await shop.mailsTo(customer.email)).toEqual([`Your order ${order.number} – Webshop`])
  })

  it('does not take the word of the browser: without the money at Stripe, the order stays unpaid', async () => {
    const customer = await shop.customer()
    const { order } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    const { data } = await customer.call(api.orders.refreshPayment, { params: { id: order.id } })
    expect(data.status).toBe('pendingPayment')
  })

  it('works without the webhook, when the customer comes back', async () => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    shop.stripe.setIntent(intentId, 'succeeded')
    const { data } = await customer.call(api.orders.refreshPayment, { params: { id: order.id } })
    expect(data.status).toBe('paid')
  })

  it('books a payment once when the same event comes many times at once', async () => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    const intent = shop.stripe.setIntent(intentId, 'succeeded')
    const answers = await Promise.all(Array.from({ length: 6 }, () => shop.stripe.sendEvent(shop.url, 'payment_intent.succeeded', intent)))
    expect(answers).toEqual([200, 200, 200, 200, 200, 200])
    const stored = await shop.services.store.get(new ObjectId(order.id))
    expect(stored.events.filter((event) => event.type === 'paid')).toHaveLength(1)
    expect(await shop.mailsTo(customer.email)).toHaveLength(1)
  })

  it('ignores an old event that arrives after the payment', async () => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    const failed = structuredClone(shop.stripe.setIntent(intentId, 'requires_payment_method', 'Your card was declined.'))
    await shop.pay(intentId)
    await shop.stripe.sendEvent(shop.url, 'payment_intent.payment_failed', failed)
    expect(await statusOf(order.id)).toBe('paid')
  })

  it('keeps the order open after a declined card and tells why', async () => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await shop.stripe.sendEvent(shop.url, 'payment_intent.payment_failed', shop.stripe.setIntent(intentId, 'requires_payment_method', 'Your card was declined.'))
    const { data } = await customer.call(api.orders.get, { params: { id: order.id } })
    expect(data).toMatchObject({ status: 'pendingPayment', paymentError: 'Your card was declined.' })
    await shop.pay(intentId)
    expect((await customer.call(api.orders.get, { params: { id: order.id } })).data).toMatchObject({ status: 'paid', paymentError: null })
  })

  it('can be tried again when the bank refuses a debit after days of work', async () => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    const params = { id: order.id }
    await shop.stripe.sendEvent(shop.url, 'payment_intent.processing', shop.stripe.setIntent(intentId, 'processing'))
    expect((await customer.call(api.orders.startPayment, { params })).error?.code).toBe('payment.in_progress')
    await shop.stripe.sendEvent(shop.url, 'payment_intent.payment_failed', shop.stripe.setIntent(intentId, 'requires_payment_method', 'The account is empty.'))
    const { data } = await customer.call(api.orders.get, { params })
    expect(data).toMatchObject({ status: 'pendingPayment', isPaymentProcessing: false, paymentError: 'The account is empty.' })
    expect((await customer.call(api.orders.startPayment, { params })).status).toBe(200)
    await shop.pay(intentId)
    expect(await statusOf(order.id)).toBe('paid')
  })

  it('says that a total is too small for Stripe, and frees the goods', async () => {
    await using other = await TestShop.open({ SHOP_SHIPPING_FEE: '0' })
    const customer = await other.customer()
    const product = await other.product({ price: 10 })
    const { data: order } = await customer.call(api.orders.create, {
      body: { checkoutId: crypto.randomUUID(), items: [{ productId: product.id, quantity: 1 }], shippingAddress: ADDRESS, expectedTotal: 10 },
    })
    const { status, error } = await customer.call(api.orders.startPayment, { params: { id: order.id } })
    expect([status, error?.code]).toEqual([409, 'payment.amount_too_small'])
    expect((await customer.call(api.orders.get, { params: { id: order.id } })).data).toMatchObject({ status: 'cancelled', cancelReason: 'shop' })
    expect(await other.stockOf(product.id)).toBe(10)
  })

  it('asks Stripe at most 60 times a minute for one customer', async () => {
    const customer = await shop.customer()
    const { order } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    const params = { id: order.id }
    await shop.database.limits.updateMany({}, { $set: { count: 60 } })
    const before = shop.stripe.requests.length
    for (const endpoint of [api.orders.startPayment, api.orders.refreshPayment, api.orders.cancel]) {
      expect((await customer.call(endpoint, { params })).error?.code).toBe('generic.too_many_requests')
    }
    expect(shop.stripe.requests.slice(before)).toEqual([])
    expect((await (await shop.customer()).call(api.orders.refreshPayment, { params })).error?.code).toBe('order.not_found')
  })

  it('opens one payment for an order, even when asked twice at once', async () => {
    const customer = await shop.customer()
    const product = await shop.product()
    const { data: order } = await customer.call(api.orders.create, {
      body: { checkoutId: crypto.randomUUID(), items: [{ productId: product.id, quantity: 1 }], shippingAddress: ADDRESS, expectedTotal: 3_490 },
    })
    const answers = await Promise.all([1, 2, 3].map(() => customer.call(api.orders.startPayment, { params: { id: order.id } })))
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200])
    expect(answers[0]?.data.clientSecret).toMatch(/_secret_/)
    expect(new Set(answers.map((answer) => answer.data.clientSecret)).size).toBe(1)
  })

  it('says so when Stripe does not answer, and works again afterwards', async () => {
    const customer = await shop.customer()
    const product = await shop.product()
    const { data: order } = await customer.call(api.orders.create, {
      body: { checkoutId: crypto.randomUUID(), items: [{ productId: product.id, quantity: 1 }], shippingAddress: ADDRESS, expectedTotal: 3_490 },
    })
    shop.stripe.isDown = true
    expect((await customer.call(api.orders.startPayment, { params: { id: order.id } })).error?.code).toBe('payment.unavailable')
    shop.stripe.isDown = false
    expect((await customer.call(api.orders.startPayment, { params: { id: order.id } })).status).toBe(200)
  })
})

describe('the email about a paid order', () => {
  const publish = (slug: 'terms' | 'returns', text: string, baseVersion: number) => shop.services.policies.publish(slug, { text, baseVersion }, 'Admin')
  afterEach(async () => {
    vi.restoreAllMocks()
    await shop.database.policyVersions.deleteMany({})
  })
  /** An order that waits for its payment, placed under these versions. */
  const place = async (policies?: OrderPoliciesDTO) => {
    const customer = await shop.customer()
    const items = [{ productId: (await shop.product()).id, quantity: 1 }]
    const { data } = await customer.call(api.orders.create, {
      body: { checkoutId: crypto.randomUUID(), items, shippingAddress: ADDRESS, expectedTotal: 3_490, ...(policies && { policies }) },
    })
    const { data: payment } = await customer.call(api.orders.startPayment, { params: { id: data.id } })
    return { customer, id: data.id, intentId: payment.clientSecret.split('_secret_')[0] ?? '' }
  }
  const textTo = async (email: string) => {
    const mails = await shop.database.mails.find({ to: email }).toArray()
    expect(mails).toHaveLength(1)
    return mails[0]?.text ?? ''
  }
  const linkTo = (path: string) => new URL(path, shop.config.publicUrl).href

  it('holds the texts that the order was placed under, and not newer ones', async () => {
    await publish('terms', '# Our terms\n\n- the old rule', 0)
    await publish('returns', 'Send it back within 30 days.', 0)
    const { customer, intentId } = await place({ terms: 1, returns: 1 })
    await publish('terms', 'The new rule', 1)
    await publish('returns', '', 1)
    await shop.pay(intentId)
    const text = await textTo(customer.email)
    const parts = [
      'Total: ', 'Terms, version of ', '# Our terms\n\n- the old rule', linkTo('/terms?version=1'), 'Returns, version of ', 'Send it back within 30 days.', linkTo('/returns?version=1'),
    ].map((part) => text.indexOf(part))
    expect(parts).not.toContain(-1)
    expect(parts).toEqual(parts.toSorted((a, b) => a - b))
    expect(text).not.toContain('The new rule')
  })

  it('has none when the order names none, or only a text of the demo in a shop that is online', async () => {
    await shop.services.policies.addDemo({ contact: 'Demo', terms: 'Demo terms', returns: 'Demo returns', privacy: 'Demo' })
    const unnamed = await place()
    await shop.pay(unnamed.intentId)
    expect(await textTo(unnamed.customer.email)).not.toMatch(/Terms|Returns|version/)

    const demo = await place({ terms: 1, returns: 1 })
    shop.stripe.setIntent(demo.intentId, 'succeeded')
    const { payments } = createServices({ ...shop, config: { ...shop.config, isOnline: true }, log: createLog(shop.config) })
    expect((await payments.refresh(new ObjectId(demo.id), new ObjectId(demo.customer.id))).status).toBe('paid')
    expect(await textTo(demo.customer.email)).not.toMatch(/Terms|Returns|version|Demo/)
  })

  it('is sent with links, and the order becomes paid, when the texts cannot be read', async () => {
    await publish('terms', 'Our terms', 0)
    const { customer, id, intentId } = await place({ terms: 1, returns: null })
    const lines: string[] = []
    const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line) => void lines.push(line) })
    const { payments } = createServices({ ...shop, log })
    shop.stripe.setIntent(intentId, 'succeeded')
    vi.spyOn(shop.database.policyVersions, 'findOne').mockRejectedValue(new Error('The connection was lost'))
    expect((await payments.refresh(new ObjectId(id), new ObjectId(customer.id))).status).toBe('paid')
    const text = await textTo(customer.email)
    expect(text).toContain(`Terms of this order: ${linkTo('/terms?version=1')}`)
    expect(text).not.toMatch(/Our terms|Returns/)
    expect(lines.map((line) => JSON.parse(line) as object)).toMatchObject([{ level: 40, orderId: id, msg: expect.stringContaining('The terms of an order could not be read') as string }])
    expect(lines.join('')).not.toContain(customer.email)
  })

  it('goes out with two texts of the greatest length', async () => {
    const [terms, returns] = ['ő'.repeat(MAX_POLICY_LENGTH), 'ű'.repeat(MAX_POLICY_LENGTH)]
    await publish('terms', terms, 0)
    await publish('returns', returns, 0)
    const { customer, intentId } = await place({ terms: 1, returns: 1 })
    await shop.pay(intentId)
    const text = await textTo(customer.email)
    expect([text.includes(terms), text.includes(returns)]).toEqual([true, true])

    using server = await openFakeServer()
    const { mails } = createServices({ ...shop, config: { ...shop.config, mail: { ...shop.config.mail, port: server.port } }, log: createLog(shop.config) })
    await shop.database.mails.deleteMany({ to: { $ne: customer.email } })
    await mails.sendQueued()
    mails.close()
    expect(server.commands).toContain(`RCPT TO:<${customer.email}>`)
    expect(await shop.mailsTo(customer.email)).toEqual([])
  })
})

describe('the webhook', () => {
  it('refuses a wrong signature', async () => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    const intent = shop.stripe.setIntent(intentId, 'succeeded')
    expect(await shop.stripe.sendEvent(shop.url, 'payment_intent.succeeded', intent, 'whsec_somebody_else')).toBe(400)
    expect(await statusOf(order.id)).toBe('pendingPayment')
  })

  it('refuses a call without a signature', async () => {
    const response = await fetch(new URL('/api/webhooks/stripe', shop.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(response.status).toBe(400)
  })

  it('answers with an error when Stripe cannot be asked, so that the event comes again', async () => {
    const customer = await shop.customer()
    const { intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    const intent = shop.stripe.setIntent(intentId, 'succeeded')
    shop.stripe.isDown = true
    expect(await shop.stripe.sendEvent(shop.url, 'payment_intent.succeeded', intent)).toBeGreaterThanOrEqual(500)
  })

  it('accepts events that have nothing to do with the shop', async () => {
    expect(await shop.stripe.sendEvent(shop.url, 'customer.created', { id: 'cus_1' })).toBe(200)
    expect(await shop.stripe.sendEvent(shop.url, 'payment_intent.succeeded', { id: 'pi_other', metadata: {} })).toBe(200)
  })

  it('keeps an order marked while any of its disputes is open', async () => {
    const customer = await shop.customer()
    const admin = await shop.admin()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await shop.pay(intentId)
    const report = async (what: 'created' | 'closed', id: string, status: string) => {
      await shop.stripe.sendEvent(shop.url, `charge.dispute.${what}`, shop.stripe.setDispute(id, intentId, status))
      return (await admin.call(api.admin.order, { params: { id: order.id } })).data.isDisputed
    }
    expect(await report('created', 'dp_first', 'needs_response')).toBe(true)
    expect(await report('created', 'dp_second', 'needs_response')).toBe(true)
    expect(await report('closed', 'dp_first', 'won')).toBe(true)
    expect(await report('closed', 'dp_second', 'lost')).toBe(false)
    // The end is reported before the start.
    expect(await report('closed', 'dp_third', 'won')).toBe(false)
    expect(await report('created', 'dp_third', 'won')).toBe(false)
    const { events, lostAmount } = await shop.services.store.get(new ObjectId(order.id))
    // Only the second one was lost.
    expect(lostAmount).toBe(order.totals.total)
    expect(events.slice(2).map(({ type, note }) => [type, note])).toEqual([
      ['disputeOpened', 'fraudulent'], ['disputeOpened', 'fraudulent'], ['disputeClosed', 'won'], ['disputeClosed', 'lost'], ['disputeClosed', 'won'],
    ])
  })

  it('marks an order with a dispute', async () => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await shop.pay(intentId)
    await shop.stripe.sendEvent(shop.url, 'charge.dispute.created', shop.stripe.setDispute('dp_1', intentId, 'needs_response'))
    expect((await shop.services.store.get(new ObjectId(order.id))).disputes).toEqual([
      { id: 'dp_1', isOpen: true, status: 'needs_response', amount: order.totals.total, currency: 'eur', dueBy: new Date(DISPUTE_DUE_BY * 1_000), isRefundable: false },
    ])
    await shop.stripe.sendEvent(shop.url, 'charge.dispute.closed', shop.stripe.setDispute('dp_1', intentId, 'won'))
    expect((await shop.services.store.get(new ObjectId(order.id))).disputes).toEqual([
      { id: 'dp_1', isOpen: false, status: 'won', amount: order.totals.total, currency: 'eur', dueBy: null, isRefundable: false },
    ])
  })

  it.each([null, 0])('has no date for a dispute that nobody can answer, for which Stripe sends %s', async (dueBy) => {
    const { order, intentId } = await shop.placeOrder(await shop.customer(), [{ productId: (await shop.product()).id, quantity: 1 }])
    await shop.pay(intentId)
    const dispute = shop.stripe.setDispute(`dp_no_date_${order.id}`, intentId, 'needs_response')
    dispute.evidence_details.due_by = dueBy
    expect(await shop.stripe.sendEvent(shop.url, 'charge.dispute.created', dispute)).toBe(200)
    expect((await shop.services.store.get(new ObjectId(order.id))).disputes).toMatchObject([{ status: 'needs_response', dueBy: null }])
  })

  it('believes what Stripe says about a dispute, and not the event', async () => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await shop.pay(intentId)
    const event = { id: 'dp_invented', object: 'dispute', payment_intent: intentId, reason: 'fraudulent', status: 'needs_response' }
    const disputes = async () => (await shop.services.store.get(new ObjectId(order.id))).disputes
    expect(await shop.stripe.sendEvent(shop.url, 'charge.dispute.created', event)).toBe(502)
    expect(await disputes()).toEqual([])
    shop.stripe.setDispute('dp_open', intentId, 'under_review')
    await shop.stripe.sendEvent(shop.url, 'charge.dispute.closed', { ...event, id: 'dp_open', status: 'won' })
    expect(await disputes()).toEqual([
      { id: 'dp_open', isOpen: true, status: 'under_review', amount: order.totals.total, currency: 'eur', dueBy: null, isRefundable: false },
    ])
  })
})

describe('what the shop remembers of the webhook', () => {
  beforeEach(() => shop.database.stripeStatus.deleteMany({}))
  const read = () => shop.services.stripeStatus.read()
  const onOverview = async () => (await (await shop.admin()).call(api.admin.overview, {})).data.webhook
  const other = { id: 'pi_other', object: 'payment_intent', metadata: {} }

  it('is the last event that it took, and the highest time of all of them', async () => {
    expect(await onOverview()).toEqual({ acceptedAt: null, refusedAt: null, refusedReason: null, missedAt: null })
    const newest = new Date('2026-12-26T10:00:00Z')
    expect(await shop.stripe.sendEvent(shop.url, 'payment_intent.succeeded', other, undefined, newest)).toBe(200)
    expect(await shop.stripe.sendEvent(shop.url, 'payment_intent.canceled', { ...other, id: 'pi_older' }, undefined, new Date('2026-12-25T10:00:00Z'))).toBe(200)
    expect((await read()).accepted).toEqual({ at: expect.any(Date) as Date, eventCreated: newest, type: 'payment_intent.canceled', objectId: 'pi_older' })
    expect(Date.parse((await onOverview()).acceptedAt ?? '')).toBeGreaterThan(Date.now() - 10_000)
  })

  it('is that Stripe sends thin events, which are refused with one warning each', async () => {
    const lines: string[] = []
    const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line) => void lines.push(line) })
    const server = createServer(createApp({ ...shop, log }))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    expect(await shop.stripe.sendThinEvent(url, 'v1.payment_intent.succeeded')).toBe(400)
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    expect(lines.filter((line) => line.includes('"level":40'))).toEqual([expect.stringContaining('payload style Snapshot')])
    expect(await read()).toMatchObject({ refused: { reason: 'thin', type: 'v1.payment_intent.succeeded' } })
    expect(await onOverview()).toMatchObject({ acceptedAt: null, refusedAt: expect.any(String) as string, refusedReason: 'thin' })
  })

  it('is an event that it could not handle, until one arrives after it', async () => {
    const { intentId } = await shop.placeOrder(await shop.customer(), [{ productId: (await shop.product()).id, quantity: 1 }])
    shop.stripe.isDown = true
    expect(await shop.stripe.sendEvent(shop.url, 'payment_intent.succeeded', shop.stripe.setIntent(intentId, 'succeeded'))).toBe(502)
    expect(await read()).toMatchObject({ refused: { reason: 'failed', type: 'payment_intent.succeeded' } })
    expect((await read()).accepted).toBeUndefined()
    expect(await onOverview()).toMatchObject({ refusedReason: 'failed' })
    expect(await shop.stripe.sendEvent(shop.url, 'payment_intent.succeeded', other)).toBe(200)
    expect(await onOverview()).toMatchObject({ refusedAt: null, refusedReason: null })
  })

  it('covers every event that docs/payments.md tells to send, and no other', async () => {
    const text = await readFile(join(import.meta.dirname, '../../../docs/payments.md'), 'utf8')
    const [, list = ''] = /--events (\S+)/.exec(text) ?? []
    expect(list.split(',').toSorted()).toEqual([...HANDLED_EVENTS].toSorted())
  })
})

describe('a dispute', () => {
  const placedOrder = async () => {
    const customer = await shop.customer()
    const product = await shop.product({ stock: 5 })
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: product.id, quantity: 1 }])
    const { total } = order.totals
    const id = new ObjectId(order.id)
    const stored = () => shop.services.store.get(id)
    /** Stripe changes the dispute, and tells the shop with this event. */
    const report = async (status: string, { type = 'updated', dispute = `dp_${order.id}`, ...details }: DisputeReport = {}) => {
      expect(await shop.stripe.sendEvent(shop.url, `charge.dispute.${type}`, shop.stripe.setDispute(dispute, intentId, status, details))).toBe(200)
      return stored()
    }
    const history = async () => (await stored()).events.filter(({ type }) => type.startsWith('dispute')).map(({ type, note }) => [type, note])
    return { customer, product, order, total, id, intentId, stored, report, history }
  }
  interface DisputeReport { type?: string; dispute?: string; amount?: number; currency?: string; is_charge_refundable?: boolean }
  const paidOrder = async () => {
    const placed = await placedOrder()
    await shop.pay(placed.intentId)
    return placed
  }

  it.each(['created', 'updated', 'closed', 'funds_withdrawn', 'funds_reinstated'])('is read when Stripe sends charge.dispute.%s', async (type) => {
    const { report, total } = await paidOrder()
    expect(await report('lost', { type })).toMatchObject({ status: 'refunded', lostAmount: total, disputes: [{ status: 'lost', isOpen: false }] })
  })

  it('about a part takes only that out of the revenue and out of what can be paid back', async () => {
    await using other = await TestShop.open()
    const admin = await other.admin()
    const { order, intentId } = await other.placeOrder(await other.customer(), [{ productId: (await other.product({ price: 5_000 })).id, quantity: 1 }])
    const { total } = order.totals
    await other.pay(intentId)
    const report = async (status: string) => {
      await other.stripe.sendEvent(other.url, 'charge.dispute.updated', other.stripe.setDispute('dp_part', intentId, status, { amount: 2_000 }))
      const { data } = await admin.call(api.admin.order, { params: { id: order.id } })
      const { revenue, toShipCount, openDisputeCount } = (await admin.call(api.admin.overview, {})).data
      return { status: data.status, refundable: data.refundable, revenue, toShipCount, openDisputeCount }
    }
    expect(await report('needs_response')).toEqual({ status: 'paid', refundable: 0, revenue: total, toShipCount: 1, openDisputeCount: 1 })
    expect(await report('lost')).toEqual({ status: 'paid', refundable: total - 2_000, revenue: total - 2_000, toShipCount: 1, openDisputeCount: 0 })
    expect(await report('won')).toEqual({ status: 'paid', refundable: total, revenue: total, toShipCount: 1, openDisputeCount: 0 })
  })

  it.each([['an appeal', ['appeal_needs_response', 'appeal_under_review', 'won'], 'updated'], ['a late win', ['won'], 'funds_reinstated']])(
    'that was lost and is won by %s gives the order its money and its status back', async (_, statuses, type) => {
      const { customer, id, total, report, history } = await paidOrder()
      const admin = await shop.admin()
      const params = { id: id.toHexString() }
      await admin.call(api.admin.shipOrder, { params, body: { carrier: 'GLS' } })
      const mails = await shop.mailsTo(customer.email)
      await report('needs_response', { type: 'created' })
      expect(await report('lost', { type: 'closed' })).toMatchObject({ status: 'refunded', lostAmount: total })
      for (const status of statuses) await report(status, { type })
      expect((await admin.call(api.admin.order, { params })).data).toMatchObject({ status: 'shipped', refundable: total, moneyBack: { reversed: 0 } })
      expect(await history()).toEqual([
        ['disputeOpened', 'fraudulent'], ['disputeClosed', 'lost'], ...(statuses.length > 1 ? [['disputeOpened', 'appeal_needs_response']] : []), ['disputeClosed', 'won'],
      ])
      // They started it at their bank, which writes to them.
      expect(await shop.mailsTo(customer.email)).toEqual(mails)
    })

  it('that was prevented counts like a lost one, and is over (S8)', async () => {
    const { report, total } = await paidOrder()
    expect(await report('prevented', { type: 'closed' })).toMatchObject({ status: 'refunded', lostAmount: total, disputes: [{ isOpen: false, status: 'prevented' }] })
  })

  it('in another currency counts for the whole payment when it is lost', async () => {
    const { report, total } = await paidOrder()
    expect(await report('lost', { amount: 100, currency: 'huf' })).toMatchObject({ status: 'refunded', lostAmount: total, disputes: [{ amount: 100, currency: 'huf' }] })
  })

  it.each([['the same id', false], ['a new id', true]])('blocks refunds from the moment an inquiry becomes a chargeback with %s', async (_, isNew) => {
    const { id, report, total, history } = await paidOrder()
    const admin = await shop.admin()
    const refundable = async () => (await admin.call(api.admin.order, { params: { id: id.toHexString() } })).data.refundable
    await report('warning_needs_response', { type: 'created' })
    await report('warning_under_review')
    expect(await refundable()).toBe(total)
    if (isNew) await report('needs_response', { type: 'created', dispute: `dp_new_${id.toHexString()}` })
    else await report('needs_response')
    expect(await refundable()).toBe(0)
    expect(await history()).toEqual([['disputeOpened', 'fraudulent'], ['disputeOpened', isNew ? 'fraudulent' : 'needs_response']])
  })

  it('ends as Stripe has it now when an answer from before the end arrives after it', async () => {
    const { stored, report, intentId, total, history } = await paidOrder()
    await report('needs_response', { type: 'created' })
    const [{ id: disputeId = '' } = {}] = (await stored()).disputes
    let reads = 0
    shop.stripe.beforeAnswer = async (request) => {
      // The first read only finds the order. The second one is what would be written.
      if (request !== `GET /v1/disputes/${disputeId}` || ++reads !== 2) return
      shop.stripe.beforeAnswer = null
      // Nobody tells the shop about this. The answer that is held back still says that it is under review.
      shop.stripe.setDispute(disputeId, intentId, 'lost')
    }
    await shop.stripe.sendEvent(shop.url, 'charge.dispute.updated', shop.stripe.setDispute(disputeId, intentId, 'under_review'))
    expect(reads).toBe(2)
    expect(await stored()).toMatchObject({ status: 'refunded', lostAmount: total, disputes: [{ status: 'lost' }] })
    expect(await history()).toEqual([['disputeOpened', 'fraudulent'], ['disputeClosed', 'lost']])
  })

  it('is never written back to what it was, not even for a moment, when another server knew more', async () => {
    const { stored, report, intentId, history } = await paidOrder()
    await report('needs_response', { type: 'created' })
    const [{ id: disputeId = '' } = {}] = (await stored()).disputes
    const statuses: unknown[] = []
    const { store, payments } = createServices({ ...shop, log: createLog(shop.config) })
    const change = store.change.bind(store)
    store.change = async (id, edit) => {
      const order = await change(id, edit)
      statuses.push(order.disputes[0]?.status)
      return order
    }
    let reads = 0
    shop.stripe.beforeAnswer = async (request) => {
      if (request !== `GET /v1/disputes/${disputeId}` || ++reads !== 2) return
      shop.stripe.beforeAnswer = null
      await report('lost', { type: 'closed' })
    }
    const event = { type: 'charge.dispute.updated', data: { object: shop.stripe.setDispute(disputeId, intentId, 'under_review') } }
    await payments.handleEvent(event as unknown as Stripe.Event)
    expect(statuses).toEqual(['lost', 'lost'])
    expect(await stored()).toMatchObject({ status: 'refunded', disputes: [{ status: 'lost' }] })
    expect(await history()).toEqual([['disputeOpened', 'fraudulent'], ['disputeClosed', 'lost']])
  })

  it('that changes each time it is read is refused, so that Stripe sends the event again', async () => {
    const { intentId, order } = await paidOrder()
    const disputeId = `dp_${order.id}`
    let isWon = false
    shop.stripe.beforeAnswer = (request) => {
      isWon = !isWon
      if (request === `GET /v1/disputes/${disputeId}`) shop.stripe.setDispute(disputeId, intentId, isWon ? 'won' : 'lost')
      return Promise.resolve()
    }
    expect(await shop.stripe.sendEvent(shop.url, 'charge.dispute.updated', shop.stripe.setDispute(disputeId, intentId, 'lost'))).toBe(502)
  })

  it('is booked once when two servers hear of it many times at once', async () => {
    const { intentId, id, total, stored, history } = await paidOrder()
    const second = createServices({ ...shop, log: createLog(shop.config) })
    const event = { type: 'charge.dispute.closed', data: { object: shop.stripe.setDispute(`dp_${id.toHexString()}`, intentId, 'lost') } } as unknown as Stripe.Event
    await Promise.all([1, 2, 3].flatMap(() => [shop.services.payments.handleEvent(event), second.payments.handleEvent(event)]))
    expect(await stored()).toMatchObject({ status: 'refunded', lostAmount: total })
    expect((await stored()).disputes).toHaveLength(1)
    expect(await history()).toEqual([['disputeClosed', 'lost']])
  })

  it.each([['open', 'needs_response', 'paid'], ['lost', 'lost', 'refunded']])('that is %s and reported before the payment makes the order paid first (S5)', async (_, disputeStatus, status) => {
    const { customer, product, intentId, report, total } = await placedOrder()
    shop.stripe.setIntent(intentId, 'succeeded')
    const reported = await report(disputeStatus, { type: 'created' })
    expect(reported).toMatchObject({ status, paidAt: expect.any(Date) as Date, reservedUntil: null, isRestocked: false, lostAmount: disputeStatus === 'lost' ? total : 0 })
    expect(reported.events.map(({ type }) => type)).toEqual(['created', 'paid', disputeStatus === 'lost' ? 'disputeClosed' : 'disputeOpened'])
    expect(await shop.mailsTo(customer.email)).toHaveLength(1)
    // The report of the payment comes later, and nothing happens twice.
    await shop.pay(intentId)
    await shop.services.payments.closeExpired()
    expect((await shop.services.store.get(reported._id))).toEqual(reported)
    expect(await shop.stockOf(product.id)).toBe(4)
  })

  it('and its payment that two servers hear of at once make the order paid once, then refunded', async () => {
    const { customer, product, intentId, id, total, stored } = await placedOrder()
    const second = createServices({ ...shop, log: createLog(shop.config) })
    const paid = { type: 'payment_intent.succeeded', data: { object: shop.stripe.setIntent(intentId, 'succeeded') } } as unknown as Stripe.Event
    const lost = { type: 'charge.dispute.closed', data: { object: shop.stripe.setDispute(`dp_${id.toHexString()}`, intentId, 'lost') } } as unknown as Stripe.Event
    await Promise.all([lost, paid, lost, paid].flatMap((event) => [shop.services.payments.handleEvent(event), second.payments.handleEvent(event)]))
    expect(await stored()).toMatchObject({ status: 'refunded', lostAmount: total, refundedAmount: 0, refunds: [] })
    expect((await stored()).events.map(({ type }) => type)).toEqual(['created', 'paid', 'disputeClosed'])
    expect(await shop.mailsTo(customer.email)).toHaveLength(1)
    expect(await shop.stockOf(product.id)).toBe(4)
  })

  it('that Stripe reports while the bank still works on the payment waits for it, and counts as soon as the order is paid', async () => {
    const { customer, intentId, report, stored, total } = await placedOrder()
    shop.stripe.setIntent(intentId, 'processing')
    expect(await report('lost')).toMatchObject({ status: 'pendingPayment', isPaymentProcessing: true, paidAt: null })
    await shop.pay(intentId)
    expect(await stored()).toMatchObject({ status: 'refunded', lostAmount: total, paidAt: expect.any(Date) as Date, reservedUntil: null })
    expect(await shop.mailsTo(customer.email)).toHaveLength(1)
  })

  it('is not booked while the payment cannot be read, so that Stripe sends the event again', async () => {
    const { intentId, order, stored } = await placedOrder()
    shop.stripe.setIntent(intentId, 'succeeded')
    shop.stripe.failing.set('payment_intents', 500)
    try {
      expect(await shop.stripe.sendEvent(shop.url, 'charge.dispute.created', shop.stripe.setDispute(`dp_${order.id}`, intentId, 'lost'))).toBe(502)
    } finally {
      shop.stripe.failing.clear()
    }
    expect(await stored()).toMatchObject({ status: 'pendingPayment', disputes: [] })
  })

  it.each(['won', 'lost'])('that an old version stored without details gets them with the next report, here %s', async (status) => {
    const { id, report, total, history } = await paidOrder()
    await report('needs_response', { type: 'created' })
    await shop.database.orders.updateOne({ _id: id }, { $set: { disputes: [{ id: `dp_${id.toHexString()}`, isOpen: true }] }, $unset: { lostAmount: 1 } })
    expect(await report('under_review')).toMatchObject({ disputes: [{ isOpen: true, status: 'under_review' }], lostAmount: 0 })
    expect(await history()).toEqual([['disputeOpened', 'fraudulent']])
    expect(await report(status, { type: 'closed' })).toMatchObject({ lostAmount: status === 'lost' ? total : 0 })
  })
})

describe('an order that is not paid', () => {
  it('is cancelled after its time, with the payment, and the goods come back', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ stock: 3 })
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: product.id, quantity: 3 }])
    expect(await shop.stockOf(product.id)).toBe(0)
    await expire(order.id)
    await shop.services.payments.closeExpired()
    const { data } = await customer.call(api.orders.get, { params: { id: order.id } })
    expect(data).toMatchObject({ status: 'cancelled', cancelReason: 'expired' })
    expect(Date.parse(data.cancelledAt ?? '')).toBeGreaterThan(Date.now() - 10_000)
    expect(await shop.stockOf(product.id)).toBe(3)
    expect(shop.stripe.intents.get(intentId)?.status).toBe('canceled')
    expect(await shop.mailsTo(customer.email)).toEqual([`Your order ${order.number} was canceled – Webshop`])
  })

  it('becomes paid instead when the customer was faster and the webhook was lost', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ stock: 3 })
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: product.id, quantity: 1 }])
    shop.stripe.setIntent(intentId, 'succeeded')
    await expire(order.id)
    await shop.services.payments.closeExpired()
    expect(await statusOf(order.id)).toBe('paid')
    expect(await shop.stockOf(product.id)).toBe(2)
  })

  it('waits while the bank works on it', async () => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await shop.stripe.sendEvent(shop.url, 'payment_intent.processing', shop.stripe.setIntent(intentId, 'processing'))
    await expire(order.id)
    await shop.services.payments.closeExpired()
    const { data } = await customer.call(api.orders.get, { params: { id: order.id } })
    expect(data).toMatchObject({ status: 'pendingPayment', isPaymentProcessing: true })
    expect(Date.parse(data.reservedUntil ?? '')).toBeGreaterThan(Date.now())
    expect((await customer.call(api.orders.cancel, { params: { id: order.id } })).error?.code).toBe('payment.in_progress')
    // Stripe would have cancelled the debit, although the customer agreed to it.
    expect(shop.stripe.intents.get(intentId)?.status).toBe('processing')
  })

  it('is not cancelled by a new checkout or the end of the account while the bank works on it, even if nobody told the shop', async () => {
    const customer = await shop.customer()
    const items = [{ productId: (await shop.product()).id, quantity: 1 }]
    const { order, intentId } = await shop.placeOrder(customer, items)
    shop.stripe.setIntent(intentId, 'processing')
    const second = await shop.placeOrder(customer, items)
    expect((await customer.call(api.account.delete, { body: { password: PASSWORD } })).error?.code).toBe('payment.in_progress')
    expect(shop.stripe.intents.get(intentId)?.status).toBe('processing')
    expect([await statusOf(order.id), await statusOf(second.order.id)]).toEqual(['pendingPayment', 'pendingPayment'])
    expect((await customer.call(api.account.session, {})).data.user).not.toBeNull()
  })

  it('is closed when Stripe does not know its payment, and stands in nobody\'s way', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ stock: 1 })
    const items = [{ productId: product.id, quantity: 1 }]
    const lost = await shop.placeOrder(customer, items)
    shop.stripe.intents.delete(lost.intentId)
    const second = await shop.placeOrder(customer, items)
    expect(await statusOf(lost.order.id)).toBe('cancelled')
    shop.stripe.intents.delete(second.intentId)
    expect((await customer.call(api.orders.startPayment, { params: { id: second.order.id } })).error?.code).toBe('order.wrong_status')
    const third = await shop.placeOrder(customer, items)
    shop.stripe.intents.delete(third.intentId)
    expect((await customer.call(api.orders.refreshPayment, { params: { id: third.order.id } })).data).toMatchObject({ status: 'cancelled', cancelReason: 'shop' })
    const fourth = await shop.placeOrder(customer, items)
    shop.stripe.intents.delete(fourth.intentId)
    await expire(fourth.order.id)
    await shop.services.payments.closeExpired()
    expect(await statusOf(fourth.order.id)).toBe('cancelled')
    expect(await shop.stockOf(product.id)).toBe(1)
  })

  it.each([400, 401, 403, 429, 500])('is not taken for one without a payment when Stripe answers %i', async (downStatus) => {
    const customer = await shop.customer()
    const { order } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await expire(order.id)
    Object.assign(shop.stripe, { isDown: true, downStatus })
    await shop.services.payments.closeExpired()
    expect((await customer.call(api.orders.refreshPayment, { params: { id: order.id } })).error?.code).toBe('payment.unavailable')
    expect(await statusOf(order.id)).toBe('pendingPayment')
  })

  it('still sends its email when the server stopped after the cancel at Stripe', async () => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await expire(order.id)
    await shop.stripe.sendEvent(shop.url, 'payment_intent.canceled', shop.stripe.setIntent(intentId, 'canceled'))
    expect(await statusOf(order.id)).toBe('cancelled')
    expect(await shop.mailsTo(customer.email)).toEqual([`Your order ${order.number} was canceled – Webshop`])
  })

  it.each(['customer', 'newCheckout'] as const)('knows that the reason was %s when the report of Stripe is faster', async (reason) => {
    const customer = await shop.customer()
    const items = [{ productId: (await shop.product()).id, quantity: 1 }]
    const { order, intentId } = await shop.placeOrder(customer, items)
    shop.stripe.beforeAnswer = async (request) => {
      if (request !== `POST /v1/payment_intents/${intentId}/cancel`) return
      shop.stripe.beforeAnswer = null
      await shop.stripe.sendEvent(shop.url, 'payment_intent.canceled', shop.stripe.intents.get(intentId) ?? {})
    }
    if (reason === 'customer') await customer.call(api.orders.cancel, { params: { id: order.id } })
    else await shop.placeOrder(customer, items)
    expect((await customer.call(api.orders.get, { params: { id: order.id } })).data).toMatchObject({ status: 'cancelled', cancelReason: reason })
    expect(await shop.mailsTo(customer.email)).toEqual([])
  })

  it('stays as it is while Stripe is down, and is closed later', async () => {
    const customer = await shop.customer()
    const { order } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await expire(order.id)
    shop.stripe.isDown = true
    await shop.services.payments.closeExpired()
    expect(await statusOf(order.id)).toBe('pendingPayment')
    shop.stripe.isDown = false
    await shop.services.payments.closeExpired()
    expect(await statusOf(order.id)).toBe('cancelled')
  })

  it('leaves no open payment behind when it is cancelled while the payment is being opened', async () => {
    const customer = await shop.customer()
    const product = await shop.product()
    const { data: order } = await customer.call(api.orders.create, {
      body: { checkoutId: crypto.randomUUID(), items: [{ productId: product.id, quantity: 1 }], shippingAddress: ADDRESS, expectedTotal: 3_490 },
    })
    shop.stripe.beforeAnswer = async (request) => {
      if (request !== 'POST /v1/payment_intents') return
      shop.stripe.beforeAnswer = null
      await customer.call(api.orders.cancel, { params: { id: order.id } })
    }
    expect((await customer.call(api.orders.startPayment, { params: { id: order.id } })).error?.code).toBe('order.wrong_status')
    const intent = [...shop.stripe.intents.values()].find(({ metadata }) => metadata.orderId === order.id)
    expect(intent?.status).toBe('canceled')
    expect(await shop.stockOf(product.id)).toBe(10)
  })

  it('returns the goods once when it is cancelled from two sides at once', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ stock: 4 })
    const { order } = await shop.placeOrder(customer, [{ productId: product.id, quantity: 2 }])
    await expire(order.id)
    await Promise.all([customer.call(api.orders.cancel, { params: { id: order.id } }), shop.services.payments.closeExpired(), shop.services.payments.closeExpired()])
    expect(await shop.stockOf(product.id)).toBe(4)
  })
})
