import { api } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createLog } from '../../src/log.ts'
import { createServices } from '../../src/services.ts'
import { TestShop } from '../support/shop.ts'
import { FEE } from '../support/stripeStandIn.ts'

const TOTAL = 5_990
const VISA = { type: 'card', brand: 'visa', last4: '4242' }

let shop: TestShop
let admin: Awaited<ReturnType<TestShop['admin']>>
beforeAll(async () => {
  shop = await TestShop.open()
  admin = await shop.admin()
})
afterAll(() => shop[Symbol.asyncDispose]())
beforeEach(() => {
  Object.assign(shop.stripe, { isDown: false, beforeAnswer: null })
  shop.stripe.failing.clear()
})

/** An order over `TOTAL` that waits for its payment. */
const placeOrder = async () => {
  const customer = await shop.customer()
  const product = await shop.product({ price: 5_000 })
  return { customer, ...(await shop.placeOrder(customer, [{ productId: product.id, quantity: 1 }])) }
}
const paidOrder = async () => {
  const placed = await placeOrder()
  await shop.pay(placed.intentId)
  return placed
}
/** The requests to Stripe while something happens. */
const requestsOf = async (work: () => Promise<unknown>): Promise<string[]> => {
  const before = shop.stripe.requests.length
  await work()
  return shop.stripe.requests.slice(before)
}

describe('how an order was paid', () => {
  it('is unknown before, and stands at the order afterwards, for the customer and for admins', async () => {
    const { customer, order, intentId } = await placeOrder()
    const params = { id: order.id }
    expect(order.paidWith).toBeNull()
    expect(Date.parse(order.reservedUntil ?? '') - Date.parse(order.createdAt)).toBe(30 * 60_000)
    await shop.pay(intentId)
    expect((await customer.call(api.orders.get, { params })).data).toMatchObject({ status: 'paid', paidWith: VISA })
    expect((await admin.call(api.admin.order, { params })).data.paidWith).toEqual(VISA)
  })

  it('is known whoever finds the payment first: the customer who comes back, the job, or a second click on "Pay"', async () => {
    const ways: ((order: Awaited<ReturnType<typeof placeOrder>>) => Promise<unknown>)[] = [
      ({ customer, order }) => customer.call(api.orders.refreshPayment, { params: { id: order.id } }),
      ({ customer, order }) => customer.call(api.orders.startPayment, { params: { id: order.id } }),
      ({ customer, order }) => customer.call(api.orders.cancel, { params: { id: order.id } }),
      async ({ order }) => {
        await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $set: { reservedUntil: new Date(0) } })
        await shop.services.payments.closeExpired()
      },
    ]
    for (const find of ways) {
      const placed = await placeOrder()
      shop.stripe.setIntent(placed.intentId, 'succeeded')
      await find(placed)
      expect(await shop.services.store.get(new ObjectId(placed.order.id))).toMatchObject({ status: 'paid', paidWith: VISA })
    }
  })

  it('has only the type for everything but cards', async () => {
    const { customer, order, intentId } = await placeOrder()
    await shop.stripe.sendEvent(shop.url, 'payment_intent.processing', shop.stripe.setIntent(intentId, 'processing'))
    expect((await customer.call(api.orders.get, { params: { id: order.id } })).data).toMatchObject({ isPaymentProcessing: true, paidWith: null })
    await shop.pay(intentId)
    expect((await customer.call(api.orders.get, { params: { id: order.id } })).data.paidWith).toEqual({ type: 'sepa_debit', brand: null, last4: null })
  })

  it.each([403, 404, 429, 500])('is left out when Stripe answers %i, and the order becomes paid all the same', async (status) => {
    shop.stripe.failing.set('charges', status)
    const { customer, order, intentId } = await placeOrder()
    expect(await shop.stripe.sendEvent(shop.url, 'payment_intent.succeeded', shop.stripe.setIntent(intentId, 'succeeded'))).toBe(200)
    expect((await customer.call(api.orders.get, { params: { id: order.id } })).data).toMatchObject({ status: 'paid', paidWith: null })
    expect(await shop.mailsTo(customer.email)).toHaveLength(1)
  })

  it('is asked once: not again for an order that is paid, and not for a payment that did not work', async () => {
    const { intentId } = await placeOrder()
    const charge = () => `GET /v1/charges/${shop.stripe.chargeOf(intentId).id}`
    const declined = shop.stripe.setIntent(intentId, 'requires_payment_method', 'Your card was declined.')
    expect(await requestsOf(() => shop.stripe.sendEvent(shop.url, 'payment_intent.payment_failed', declined))).not.toContain(charge())
    expect(await requestsOf(() => shop.pay(intentId))).toContain(charge())
    expect(await requestsOf(() => shop.pay(intentId))).toEqual([`GET /v1/payment_intents/${intentId}`])
  })

  it('stays null for an order that was canceled while Stripe was asked, and the money goes back', async () => {
    const { order, intentId } = await placeOrder()
    const id = new ObjectId(order.id)
    shop.stripe.beforeAnswer = async (request) => {
      if (!request.startsWith('GET /v1/charges/')) return
      shop.stripe.beforeAnswer = null
      await shop.services.store.change(id, (current) => {
        Object.assign(current, { status: 'cancelled', cancelReason: 'shop', reservedUntil: null })
      })
    }
    await shop.pay(intentId)
    expect(await shop.services.store.get(id)).toMatchObject({ status: 'cancelled', paidWith: null, refundedAmount: TOTAL })
  })

  it('counts as unknown in an order that the version before has made', async () => {
    const { customer, order, intentId } = await placeOrder()
    const params = { id: order.id }
    await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $unset: { paidWith: 1 } })
    expect((await customer.call(api.orders.get, { params })).data.paidWith).toBeNull()
    await shop.pay(intentId)
    expect((await customer.call(api.orders.get, { params })).data.paidWith).toEqual(VISA)
  })
})

describe('the payment of an order for admins', () => {
  const read = async (orderId: string) => (await admin.call(api.admin.orderPayment, { params: { id: orderId } })).data
  const nothing = { charge: null, fee: null, left: null, notRead: null }

  it('is not shown to anybody else', async () => {
    const { customer, order } = await paidOrder()
    const params = { id: order.id }
    const requests = await requestsOf(async () => {
      expect((await customer.call(api.admin.orderPayment, { params })).error?.code).toBe('account.not_allowed')
      expect((await shop.visitor().call(api.admin.orderPayment, { params })).error?.code).toBe('account.not_signed_in')
    })
    expect(requests).toEqual([])
  })

  it('has everything that Stripe knows, also after a refund', async () => {
    const { order, intentId } = await paidOrder()
    const charge = { paidWith: VISA, charged: TOTAL, refunded: 0, risk: 'normal', receiptUrl: `https://pay.stripe.com/receipts/${intentId}` }
    const fee = { amount: FEE, currency: 'eur' }
    expect(await read(order.id)).toEqual({ state: 'succeeded', charge, fee, left: TOTAL - FEE, notRead: null })

    const refund = (amount: number) => admin.call(api.admin.refundOrder, {
      params: { id: order.id }, body: { refundId: crypto.randomUUID(), amount, reason: 'Broken', restock: false },
    })
    await refund(1_000)
    expect(await read(order.id)).toEqual({ state: 'succeeded', charge: { ...charge, refunded: 1_000 }, fee, left: TOTAL - 1_000 - FEE, notRead: null })
    await refund(TOTAL - 1_000)
    expect(await read(order.id)).toMatchObject({ charge: { refunded: TOTAL }, left: -FEE })
  })

  it('says that there is no payment, that Stripe does not know it, or that nobody has tried to pay', async () => {
    const { order, intentId } = await placeOrder()
    expect(await read(order.id)).toEqual({ ...nothing, state: 'open' })
    shop.stripe.intents.delete(intentId)
    expect(await read(order.id)).toEqual({ ...nothing, state: 'unknown' })
    await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $set: { paymentIntentId: null } })
    expect(await requestsOf(async () => expect(await read(order.id)).toEqual({ ...nothing, state: 'none' }))).toEqual([])
    expect((await admin.call(api.admin.orderPayment, { params: { id: new ObjectId().toHexString() } })).error?.code).toBe('order.not_found')
  })

  it('counts nothing as charged after a declined card, or while the bank works on a debit', async () => {
    const { order, intentId } = await placeOrder()
    shop.stripe.setIntent(intentId, 'requires_payment_method', 'Your card was declined.')
    expect(await read(order.id)).toEqual({
      ...nothing, state: 'open', charge: { paidWith: VISA, charged: 0, refunded: 0, risk: 'normal', receiptUrl: null },
    })
    shop.stripe.setIntent(intentId, 'processing')
    expect(await read(order.id)).toEqual({
      ...nothing, state: 'processing', charge: { paidWith: { type: 'sepa_debit', brand: null, last4: null }, charged: 0, refunded: 0, risk: null, receiptUrl: null },
    })
    shop.stripe.setIntent(intentId, 'canceled')
    expect((await read(order.id)).state).toBe('cancelled')
  })

  it('does not tell what is left when the fee is in another currency, or after a dispute', async () => {
    const { order, intentId } = await paidOrder()
    // The account is in a currency that the shop does not know.
    Object.assign(shop.stripe.balanceTransactionOf(intentId), { currency: 'sgd', amount: 9_000, fee: 200, net: 8_800 })
    expect(await read(order.id)).toMatchObject({ charge: { charged: TOTAL }, fee: { amount: 200, currency: 'sgd' }, left: null, notRead: null })

    const disputed = await paidOrder()
    shop.stripe.chargeOf(disputed.intentId).disputed = true
    expect(await read(disputed.order.id)).toMatchObject({ fee: { amount: FEE }, left: null, notRead: null })
  })

  it('has no fee yet while Stripe has not written it down', async () => {
    const { order, intentId } = await paidOrder()
    shop.stripe.chargeOf(intentId).balance_transaction = null
    expect(await read(order.id)).toMatchObject({ state: 'succeeded', charge: { charged: TOTAL }, fee: null, left: null, notRead: null })
  })

  it.each([[403, 'notAllowed'], [500, 'noAnswer'], [404, 'noAnswer']] as const)('shows the rest and what is missing when Stripe answers %i', async (status, reason) => {
    const { order } = await paidOrder()
    shop.stripe.failing.set('balance_transactions', status)
    expect(await read(order.id)).toMatchObject({ state: 'succeeded', charge: { charged: TOTAL }, fee: null, left: null, notRead: { part: 'fee', reason } })
    shop.stripe.failing.set('charges', status)
    expect(await read(order.id)).toEqual({ ...nothing, state: 'succeeded', notRead: { part: 'charge', reason } })
  })

  describe('with a dispute that is stored as open', () => {
    const disputedOrder = async () => {
      const placed = await paidOrder()
      const report = shop.stripe.setDispute(`dp_${placed.intentId}`, placed.intentId, 'needs_response')
      expect(await shop.stripe.sendEvent(shop.url, 'charge.dispute.created', report)).toBe(200)
      const shown = async () => (await admin.call(api.admin.order, { params: { id: placed.order.id } })).data
      expect(await shown()).toMatchObject({ isDisputed: true, refundable: 0 })
      return { ...placed, shown }
    }

    it('writes down how the dispute ended when the report of it got lost, and asks no more after that', async () => {
      const { order, intentId, shown } = await disputedOrder()
      shop.stripe.setDispute(`dp_${intentId}`, intentId, 'won')
      expect(await read(order.id)).toMatchObject({ state: 'succeeded', charge: { charged: TOTAL } })
      expect(await shown()).toMatchObject({ isDisputed: false, refundable: TOTAL, disputes: [{ state: 'won' }] })
      const requests = await requestsOf(() => read(order.id))
      expect(requests).toHaveLength(3)
      expect(requests.join()).not.toContain('disputes')
    })

    it.each([['a test order with live keys', false, 'sk_live_stand_in'], ['a real order with test keys', true, 'sk_test_stand_in']])(
      'asks nothing about the dispute of %s, and says that the payment is not known', async (_, isLive, secretKey) => {
        const { order, intentId, shown } = await disputedOrder()
        await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $set: { isLive } })
        Object.assign(shop.stripe.intents.get(intentId) ?? {}, { livemode: isLive })
        const before = await shown()
        const { adminPayments } = createServices({ ...shop, log: createLog(shop.config), config: { ...shop.config, stripe: { ...shop.config.stripe, secretKey } } })
        const requests = await requestsOf(async () => {
          expect(await adminPayments.get(new ObjectId(order.id), new ObjectId())).toEqual({ ...nothing, state: 'unknown' })
        })
        expect(requests).toEqual([`GET /v1/payment_intents/${intentId}`])
        expect(await shown()).toEqual(before)
      })

    it.each([['no answer', 500], ['a key without the right', 403]])('shows the payment as before and keeps the dispute: %s', async (_, status) => {
      const { order, intentId, shown } = await disputedOrder()
      const [payment, before] = [await read(order.id), await shown()]
      shop.stripe.setDispute(`dp_${intentId}`, intentId, 'won')
      shop.stripe.failing.set('disputes', status)
      expect(await read(order.id)).toEqual(payment)
      expect(await shown()).toEqual(before)
    })
  })

  it('is an error when Stripe does not even tell the state', async () => {
    const { order } = await paidOrder()
    shop.stripe.isDown = true
    const { status, error } = await admin.call(api.admin.orderPayment, { params: { id: order.id } })
    expect([status, error?.code]).toEqual([502, 'payment.unavailable'])
  })

  it('is in the limit for calls to Stripe', async () => {
    const { order } = await paidOrder()
    const params = { id: order.id }
    await read(order.id)
    await shop.database.limits.updateMany({}, { $set: { count: 60 } })
    expect(await requestsOf(async () => {
      expect((await admin.call(api.admin.orderPayment, { params })).error?.code).toBe('generic.too_many_requests')
    })).toEqual([])
    await shop.database.limits.deleteMany({})
  })
})
