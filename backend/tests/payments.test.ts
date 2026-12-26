import { api } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ADDRESS, PASSWORD, TestShop } from './support/shop.ts'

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
    // An answer of Stripe that was on its way for a long time.
    expect(await report('created', 'dp_second', 'needs_response')).toBe(false)
    const { events } = await shop.services.store.get(new ObjectId(order.id))
    expect(events.slice(2).map(({ type, note }) => [type, note])).toEqual([
      ['disputeOpened', 'fraudulent'], ['disputeOpened', 'fraudulent'], ['disputeClosed', 'won'], ['disputeClosed', 'lost'], ['disputeClosed', 'won'],
    ])
  })

  it('marks an order with a dispute', async () => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await shop.pay(intentId)
    await shop.stripe.sendEvent(shop.url, 'charge.dispute.created', shop.stripe.setDispute('dp_1', intentId, 'needs_response'))
    expect((await shop.services.store.get(new ObjectId(order.id))).disputes).toEqual([{ id: 'dp_1', isOpen: true }])
    await shop.stripe.sendEvent(shop.url, 'charge.dispute.closed', shop.stripe.setDispute('dp_1', intentId, 'won'))
    expect((await shop.services.store.get(new ObjectId(order.id))).disputes).toEqual([{ id: 'dp_1', isOpen: false }])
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
    expect(await disputes()).toEqual([{ id: 'dp_open', isOpen: true }])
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
