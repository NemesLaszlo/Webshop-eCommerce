import { api } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createLog } from '../../src/log.ts'
import { createServices } from '../../src/services.ts'
import { TestShop } from '../support/shop.ts'

let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open()
})
afterAll(() => shop[Symbol.asyncDispose]())
beforeEach(() => {
  Object.assign(shop.stripe, { isDown: false, beforeAnswer: null })
})

const stored = (id: string) => shop.services.store.get(new ObjectId(id))
const place = async (customer?: Awaited<ReturnType<TestShop['customer']>>) => {
  const buyer = customer ?? await shop.customer()
  const product = await shop.product()
  const { order, intentId } = await shop.placeOrder(buyer, [{ productId: product.id, quantity: 2 }])
  return { id: order.id, number: order.number, intentId, customer: buyer, stock: () => shop.stockOf(product.id) }
}
const report = (intentId: string) => shop.stripe.sendEvent(shop.url, 'payment_intent.payment_failed', shop.stripe.intents.get(intentId) ?? {})
/** Each one is a new charge, with the same words. */
const fail = async (intentId: string, times = 1) => {
  for (let round = 0; round < times; round++) {
    shop.stripe.setIntent(intentId, 'requires_payment_method', 'Your card was declined.')
    expect(await report(intentId)).toBe(200)
  }
}
const failures = async (id: string) => (await stored(id)).events.filter(({ type }) => type === 'paymentFailed').length

describe('a try to pay that failed', () => {
  it('ends the order the tenth time: the payment is canceled and the goods are back', async () => {
    const { id, intentId, customer, stock } = await place()
    await fail(intentId, 9)
    expect(await stored(id)).toMatchObject({ status: 'pendingPayment', paymentError: 'Your card was declined.' })
    expect(await stock()).toBe(8)
    await fail(intentId)
    expect(await stored(id)).toMatchObject({ status: 'cancelled', cancelReason: 'shop', isRestocked: true })
    expect((await stored(id)).events.at(-1)).toMatchObject({ type: 'cancelled', by: null, note: '10 tries to pay failed.' })
    expect(await failures(id)).toBe(10)
    expect(await stock()).toBe(10)
    expect(shop.stripe.intents.get(intentId)?.status).toBe('canceled')
    expect((await customer.call(api.orders.startPayment, { params: { id } })).error?.code).toBe('order.wrong_status')
  })

  it('counts once however often it is told, on two servers at once too', async () => {
    const { id, intentId, customer } = await place()
    await fail(intentId, 9)
    const other = createServices({ ...shop, log: createLog(shop.config) })
    await Promise.all([report(intentId), report(intentId), other.payments.refresh(new ObjectId(id), new ObjectId(customer.id))])
    expect((await stored(id)).failedChargeIds).toHaveLength(9)
    expect(await failures(id)).toBe(9)
    expect((await stored(id)).status).toBe('pendingPayment')
  })

  it('does not count when the bank was not asked, but its words are shown', async () => {
    const { id, intentId } = await place()
    await fail(intentId)
    const intent = shop.stripe.intents.get(intentId)
    Object.assign(intent ?? {}, { last_payment_error: { message: 'You did not approve it.' } })
    await report(intentId)
    expect(await stored(id)).toMatchObject({ paymentError: 'You did not approve it.', failedChargeIds: [expect.any(String)] })
    const other = await place()
    Object.assign(shop.stripe.intents.get(other.intentId) ?? {}, { last_payment_error: { message: 'You did not approve it.' } })
    await report(other.intentId)
    expect(await stored(other.id)).toMatchObject({ paymentError: 'You did not approve it.', failedChargeIds: [] })
  })

  it('does not end an order that is paid at that moment', async () => {
    const { id, intentId, stock } = await place()
    await fail(intentId, 9)
    shop.stripe.setIntent(intentId, 'requires_payment_method', 'Your card was declined.')
    // The eleventh try goes through between the look at the payment and its cancel.
    let looks = 0
    shop.stripe.beforeAnswer = (request) => {
      if (request === `GET /v1/payment_intents/${intentId}` && ++looks === 2) shop.stripe.setIntent(intentId, 'succeeded')
      return Promise.resolve()
    }
    expect(await report(intentId)).toBe(200)
    expect(await stored(id)).toMatchObject({ status: 'paid', isRestocked: false })
    expect(await stock()).toBe(8)
  })

  it('does not end an order that a bank works on', async () => {
    const { id, intentId, customer } = await place()
    await fail(intentId, 9)
    shop.stripe.setIntent(intentId, 'requires_payment_method', 'Your card was declined.')
    await shop.database.orders.updateOne({ _id: new ObjectId(id) }, { $push: { failedChargeIds: 'ch_tenth' } })
    await shop.stripe.sendEvent(shop.url, 'payment_intent.processing', shop.stripe.setIntent(intentId, 'processing'))
    expect(await stored(id)).toMatchObject({ status: 'pendingPayment', isPaymentProcessing: true })
    expect((await customer.call(api.orders.startPayment, { params: { id } })).error?.code).toBe('payment.in_progress')
  })

  it('ends the order later when Stripe did not answer the tenth time', async () => {
    const [heard, comesBack] = [await place(), await place()]
    for (const { id, intentId } of [heard, comesBack]) {
      await fail(intentId, 9)
      shop.stripe.setIntent(intentId, 'requires_payment_method', 'Your card was declined.')
      let looks = 0
      shop.stripe.beforeAnswer = (request) => {
        if (request === `GET /v1/payment_intents/${intentId}` && ++looks === 1) shop.stripe.isDown = true
        return Promise.resolve()
      }
      // Stripe sends it again after that.
      expect(await report(intentId)).toBe(502)
      expect(await stored(id)).toMatchObject({ status: 'pendingPayment', failedChargeIds: { length: 10 } })
      Object.assign(shop.stripe, { isDown: false, beforeAnswer: null })
    }
    await report(heard.intentId)
    expect((await stored(heard.id)).status).toBe('cancelled')
    expect((await comesBack.customer.call(api.orders.startPayment, { params: { id: comesBack.id } })).error?.code).toBe('order.wrong_status')
    expect((await stored(comesBack.id)).status).toBe('cancelled')
  })

  it('is counted in an order of the version before', async () => {
    const { id, intentId } = await place()
    await shop.database.orders.updateOne({ _id: new ObjectId(id) }, { $unset: { failedChargeIds: 1 } })
    await fail(intentId)
    expect((await stored(id)).failedChargeIds).toHaveLength(1)
  })

  it('stops an account after ten such orders in a day, but not after ten that the shop ended for another reason', async () => {
    const [tester, unlucky] = [await shop.customer(), await shop.customer()]
    const orders = async (customer: typeof tester, failedChargeIds: string[]) => {
      const { id } = await place(customer)
      const order = await stored(id)
      await shop.database.orders.deleteOne({ _id: order._id })
      await shop.database.orders.insertMany(Array.from({ length: 10 }, (_, index) => ({
        ...order, _id: new ObjectId(), number: `${order.number}-${index}`, checkoutId: crypto.randomUUID(), paymentIntentId: null,
        status: 'cancelled' as const, cancelReason: 'shop' as const, reservedUntil: null, failedChargeIds,
      })))
    }
    await orders(tester, Array.from({ length: 10 }, (_, index) => `ch_${index}`))
    await orders(unlucky, Array.from({ length: 9 }, (_, index) => `ch_${index}`))
    await expect(place(tester)).rejects.toMatchObject({ code: 'order.too_many_unpaid' })
    expect((await place(unlucky)).id).toBeTruthy()
  })
})

describe('the text on the bank statement', () => {
  it('is the number of the order', async () => {
    const { number, intentId } = await place()
    expect(shop.stripe.intents.get(intentId)?.statement_descriptor_suffix).toBe(`NO ${number}`)
  })

  it('does not get in the way of a payment that the version before opened and did not save', async () => {
    const { id, intentId, customer } = await place()
    await shop.database.orders.updateOne({ _id: new ObjectId(id) }, { $set: { paymentIntentId: null } })
    // What the version before sent for the same order, with the same key.
    const sent = shop.stripe.inputs.findLast((text) => text.includes(id)) ?? ''
    shop.stripe.forgetKeys()
    shop.stripe.remember(`order-${id}`, sent.split('&').filter((part) => !part.startsWith('statement_descriptor_suffix')).join('&'), shop.stripe.intents.get(intentId))
    const { data } = await customer.call(api.orders.startPayment, { params: { id } })
    expect(data.clientSecret).toBe(shop.stripe.intents.get(intentId)?.client_secret)
    expect(await stored(id)).toMatchObject({ paymentIntentId: intentId, isLive: false })
  })

  it('leaves a key alone that was used for something else', async () => {
    const { id, customer } = await place()
    await shop.database.orders.updateOne({ _id: new ObjectId(id) }, { $set: { paymentIntentId: null } })
    shop.stripe.remember(`order-${id}`, 'amount=1', {})
    const count = shop.stripe.intents.size
    expect((await customer.call(api.orders.startPayment, { params: { id } })).error?.code).toBe('payment.unavailable')
    expect(shop.stripe.intents.size).toBe(count)
    expect((await stored(id)).paymentIntentId).toBeNull()
  })
})
