import { api } from '@webshop/contracts'
import { ObjectId } from 'mongodb'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { TestShop } from './support/shop.ts'

let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open()
})
afterAll(() => shop[Symbol.asyncDispose]())
beforeEach(() => {
  Object.assign(shop.stripe, { isDown: false, refundStatus: 'succeeded', refundRefusal: null, beforeAnswer: null })
})

const statusOf = async (id: string) => (await shop.services.store.get(new ObjectId(id))).status

describe('refunds', () => {
  const paidOrder = async (quantity = 2) => {
    const customer = await shop.customer()
    const product = await shop.product({ price: 5_000, stock: 5 })
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: product.id, quantity }])
    await shop.pay(intentId)
    return { customer, product, order, intentId, admin: await shop.admin() }
  }
  const refund = (amount: number, restock = false) => ({ refundId: crypto.randomUUID(), amount, reason: 'Broken', restock })

  const refundsAtStripe = (intentId: string) => [...shop.stripe.refunds.values()].filter((entry) => entry.payment_intent === intentId)
  /** As if somebody had made it in the Stripe Dashboard. */
  const refundInDashboard = (id: string, amount: number, intentId: string) => {
    const entry = { id, object: 'refund' as const, amount, payment_intent: intentId, status: 'succeeded', failure_reason: null, metadata: {} }
    shop.stripe.refunds.set(id, entry)
    return entry
  }

  it('pays back a part, and then the rest', async () => {
    const { admin, order, product, customer } = await paidOrder()
    const first = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(4_000) })
    expect(first.data).toMatchObject({ status: 'paid', refundedAmount: 4_000, refunds: [{ amount: 4_000, status: 'succeeded' }] })
    const rest = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(order.totals.total - 4_000, true) })
    expect(rest.data).toMatchObject({ status: 'refunded', refundedAmount: order.totals.total, isRestocked: true })
    expect(await shop.stockOf(product.id)).toBe(5)
    expect(await shop.mailsTo(customer.email)).toHaveLength(3)
  })

  it('never pays back more than was paid, not even at the same moment', async () => {
    const { admin, order } = await paidOrder()
    const { total } = order.totals
    const answers = await Promise.all([1, 2, 3, 4].map(() => admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(total) })))
    expect(answers.filter((answer) => answer.status === 200)).toHaveLength(1)
    const sum = [...shop.stripe.refunds.values()].filter((entry) => entry.metadata.refundId && answers.some((a) => a.data.refunds?.some((r) => r.id === entry.metadata.refundId))).reduce((all, entry) => all + entry.amount, 0)
    expect(sum).toBe(total)
  })

  it('pays back once when the same refund is sent twice', async () => {
    const { admin, order, intentId } = await paidOrder()
    const body = refund(1_000)
    await Promise.all([1, 2].map(() => admin.call(api.admin.refundOrder, { params: { id: order.id }, body })))
    expect(refundsAtStripe(intentId)).toHaveLength(1)
    const stored = await shop.services.store.get(new ObjectId(order.id))
    expect(stored).toMatchObject({ refundedAmount: 1_000, refunds: [{ id: body.refundId, amount: 1_000, status: 'succeeded' }] })
    expect(stored.refunds).toHaveLength(1)
  })

  it('does not pay back again when Stripe has the refund but has forgotten its key', async () => {
    const { admin, order, intentId } = await paidOrder()
    await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(1_000) })
    // As if the server had died before it saved the answer of Stripe, and came back days later.
    await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $set: { 'refunds.0.status': 'pending', 'refunds.0.stripeRefundId': null } })
    shop.stripe.forgetKeys()
    await shop.services.refunds.finishPending()
    const [entry, ...others] = refundsAtStripe(intentId)
    expect(others).toEqual([])
    expect((await shop.services.store.get(new ObjectId(order.id))).refunds).toMatchObject([{ status: 'succeeded', stripeRefundId: entry?.id }])
  })

  it('finishes a refund later when Stripe was down', async () => {
    const { admin, order } = await paidOrder()
    shop.stripe.isDown = true
    const { data } = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(order.totals.total) })
    expect(data.refunds).toMatchObject([{ status: 'pending' }])
    // The money is on its way back, so the parcel must stay.
    expect((await admin.call(api.admin.shipOrder, { params: { id: order.id }, body: { carrier: 'Post' } })).error?.code).toBe('order.wrong_status')
    shop.stripe.isDown = false
    await shop.services.refunds.finishPending()
    expect(await statusOf(order.id)).toBe('refunded')
  })

  it('frees the amount again when Stripe refuses', async () => {
    const { admin, order } = await paidOrder()
    shop.stripe.refundRefusal = 'Your balance is too low.'
    const { data } = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(1_000) })
    expect(data).toMatchObject({ status: 'paid', refundedAmount: 0, refunds: [{ status: 'failed' }] })
  })

  it('opens the order again when the bank sends the money back', async () => {
    const { admin, order } = await paidOrder()
    const { data } = await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(order.totals.total) })
    expect(data.status).toBe('refunded')
    const entry = [...shop.stripe.refunds.values()].find(({ metadata }) => metadata.refundId === data.refunds[0]?.id)
    if (!entry) throw new Error('The refund is missing')
    entry.status = 'failed'
    entry.failure_reason = 'lost_or_stolen_card'
    await shop.stripe.sendEvent(shop.url, 'refund.failed', entry)
    expect((await admin.call(api.admin.order, { params: { id: order.id } })).data).toMatchObject({ status: 'paid', refundedAmount: 0 })
  })

  it('takes over a refund from the Stripe Dashboard once', async () => {
    const { admin, order, intentId } = await paidOrder()
    const entry = refundInDashboard('re_dashboard', 700, intentId)
    await Promise.all(['refund.created', 'refund.updated'].map((type) => shop.stripe.sendEvent(shop.url, type, entry)))
    expect((await admin.call(api.admin.order, { params: { id: order.id } })).data).toMatchObject({ refundedAmount: 700, refunds: [{ amount: 700, status: 'succeeded' }] })
  })

  it('refuses an order that is not paid', async () => {
    const customer = await shop.customer()
    const { order } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    const { error } = await (await shop.admin()).call(api.admin.refundOrder, { params: { id: order.id }, body: refund(100) })
    expect(error?.code).toBe('order.wrong_status')
  })

  it('refuses an order that was not paid at Stripe, such as one of the demo data', async () => {
    const { admin, order } = await paidOrder()
    await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $set: { paymentIntentId: null } })
    expect((await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: refund(100) })).error?.code).toBe('order.wrong_status')
  })

  it('returns a payment that arrives for a cancelled order', async () => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await customer.call(api.orders.cancel, { params: { id: order.id } })
    await shop.pay(intentId)
    const stored = await shop.services.store.get(new ObjectId(order.id))
    expect(stored).toMatchObject({ status: 'cancelled', refunds: [{ amount: order.totals.total, status: 'succeeded' }] })
  })

  it.each([['a part', 700], ['all', 3_490]])('returns only what is left of a late payment when %s went back already', async (_, amount) => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await customer.call(api.orders.cancel, { params: { id: order.id } })
    await shop.stripe.sendEvent(shop.url, 'refund.created', refundInDashboard(`re_early_${amount}`, amount, intentId))
    expect(await shop.stripe.sendEvent(shop.url, 'payment_intent.succeeded', shop.stripe.setIntent(intentId, 'succeeded'))).toBe(200)
    const stored = await shop.services.store.get(new ObjectId(order.id))
    expect(stored.refundedAmount).toBe(order.totals.total)
    expect(stored.refunds.map((entry) => entry.amount)).toEqual([amount, order.totals.total - amount].filter(Boolean))
  })
})
