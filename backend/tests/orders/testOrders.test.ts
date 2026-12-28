import { api, ORDER_POLICY_SLUGS, type QueryAdminOrdersDTO } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLog } from '../../src/log.ts'
import type { OrderDocument } from '../../src/models/orders/order.document.ts'
import { IS_TEST_ORDER, isTestOrder } from '../../src/services/orders/order.store.ts'
import { describe as describeReport } from '../../src/services/orders/testOrder.service.ts'
import { createServices } from '../../src/services.ts'
import { runCommand } from '../support/command.ts'
import { TestShop } from '../support/shop.ts'

const ALERTS = 'alerts@example.com'
let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open({ SHOP_ALERT_EMAIL: ALERTS })
})
afterAll(() => shop[Symbol.asyncDispose]())
beforeEach(async () => {
  await shop.database.orders.deleteMany({})
  await shop.database.mails.deleteMany({})
  shop.stripe.requests.length = 0
  Object.assign(shop.stripe, { isDown: false, downStatus: 500, downMessage: 'Out of order', refundStatus: 'succeeded', beforeAnswer: null })
})
afterEach(() => vi.restoreAllMocks())

/** The same shop after its keys were changed to live ones. */
const live = () => createServices({ ...shop, log: createLog(shop.config), config: { ...shop.config, stripe: { ...shop.config.stripe, secretKey: 'sk_live_stand_in' } } })
const stored = (id: string) => shop.services.store.get(new ObjectId(id))
const set = (id: string, values: Partial<OrderDocument>) => shop.database.orders.updateOne({ _id: new ObjectId(id) }, { $set: values })
const numbers = async () => (await shop.database.orders.find().sort({ number: 1 }).toArray()).map(({ number }) => number)

const place = async () => {
  const product = await shop.product()
  const customer = await shop.customer()
  const { order, intentId } = await shop.placeOrder(customer, [{ productId: product.id, quantity: 3 }])
  return { id: order.id, number: order.number, total: order.totals.total, intentId, customer, stock: () => shop.stockOf(product.id) }
}
const pay = async () => {
  const order = await place()
  await shop.pay(order.intentId)
  return order
}
/** Real money, as the shop has it after its keys were changed, or as somebody who tries test keys in a real shop finds it. */
const payForReal = async () => {
  const order = await pay()
  await set(order.id, { isLive: true })
  Object.assign(shop.stripe.intents.get(order.intentId) ?? {}, { livemode: true })
  return order
}
/** As the seed makes them. */
const demo = async () => {
  const order = await pay()
  await set(order.id, { paymentIntentId: null, isLive: null, shipment: { carrier: 'GLS', trackingNumber: '', shippedAt: new Date() } })
  return order
}
const refund = async (services: TestShop['services'], id: string) =>
  services.refunds.refund(new ObjectId(id), { refundId: crypto.randomUUID(), amount: 100, reason: 'Late', restock: false }, 'Admin')

describe('the mode of an order', () => {
  it('is what Stripe said when the payment was opened, and admins see it', async () => {
    const [test, real, old, shown] = [await pay(), await payForReal(), await pay(), await demo()]
    await set(old.id, { isLive: null })
    expect((await stored(test.id)).isLive).toBe(false)
    const admin = await shop.admin()
    const { items } = (await admin.call(api.admin.orders, { query: { page: 1, pageSize: 10 } })).data
    const expected = { [test.id]: true, [real.id]: false, [old.id]: false, [shown.id]: true }
    expect(Object.fromEntries(items.map(({ id, isTest }) => [id, isTest]))).toEqual(expected)
    for (const [id, isTest] of Object.entries(expected)) expect((await admin.call(api.admin.order, { params: { id } })).data.isTest).toBe(isTest)
  })

  it('means the same for the database as for an order that is loaded', async () => {
    const { id } = await pay()
    const { _id, paidAt, ...order } = await stored(id)
    const modes = [true, false, null, undefined]
    const variants = modes.flatMap((isLive) => [null, 'pi'].flatMap((payment) => [null, paidAt].map((paid) => ({ isLive, payment, paid }))))
    await shop.database.orders.deleteOne({ _id })
    await shop.database.orders.insertMany(variants.map(({ isLive, payment, paid }, index) => {
      const { isLive: _, ...rest } = order
      const values = { _id: new ObjectId(), number: String(index), checkoutId: crypto.randomUUID(), paymentIntentId: payment && `${payment}_${index}`, paidAt: paid }
      return { ...rest, ...values, ...(isLive !== undefined && { isLive }) }
    }))
    const all = await shop.database.orders.find().toArray()
    const found = await shop.database.orders.find(IS_TEST_ORDER).toArray()
    expect(found.map(({ number }) => number).toSorted()).toEqual(all.filter(isTestOrder).map(({ number }) => number).toSorted())
    // Four that are marked, and the two of the demo data: paid, without a payment, and without a mode.
    expect(found).toHaveLength(6)
  })

  it('is stored with a live key too, and learned for a payment that the version before opened', async () => {
    const customer = await shop.customer()
    const { id, intentId } = await place()
    await shop.database.orders.updateOne({ _id: new ObjectId(id) }, { $unset: { isLive: 1, failedChargeIds: 1 } })
    await shop.pay(intentId)
    expect(await stored(id)).toMatchObject({ status: 'paid', isLive: false })
    const { order } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await set(order.id, { paymentIntentId: null, isLive: null })
    shop.stripe.forgetKeys()
    await live().payments.start(new ObjectId(order.id), new ObjectId(customer.id))
    expect((await stored(order.id)).isLive).toBe(true)
  })

  it('decides what is in the revenue of a shop with live keys, and nothing with test keys', async () => {
    const [, real, old] = [await pay(), await payForReal(), await pay(), await demo()]
    await set(old.id, { isLive: null })
    expect(await live().overview.get()).toMatchObject({ orderCount: 2, revenue: real.total + old.total })
    expect(await shop.services.overview.get()).toMatchObject({ orderCount: 4 })
  })

  it('decides in the same way what waits for an admin, on the overview and in the list', async () => {
    const dispute = { id: 'dp_1', isOpen: true, status: 'needs_response', amount: 100, currency: 'eur', dueBy: null, isRefundable: false }
    const statement = { statedAt: new Date(), name: 'Anna Kiss', email: 'anna@example.com', isSignedIn: true, productIds: null, isOpen: true, closedAt: null, closedBy: null }
    const addOneOfEach = async (make: typeof pay) => {
      await make()
      await set((await make()).id, { disputes: [dispute], isRestocked: true })
      await set((await make()).id, { owedAmount: 100, isRestocked: true })
      await set((await make()).id, { withdrawals: [statement] })
    }
    await addOneOfEach(pay)
    await demo()
    const counts = async ({ overview }: TestShop['services']) => {
      const { toShipCount, openDisputeCount, owedRefundCount, withdrawalCount } = await overview.get()
      return { toShipCount, openDisputeCount, owedRefundCount, withdrawalCount }
    }
    const all = (number: number) => ({ toShipCount: number, openDisputeCount: number, owedRefundCount: number, withdrawalCount: number })
    const listed = async ({ orders }: TestShop['services'], filter: Partial<QueryAdminOrdersDTO> = {}) =>
      (await orders.query({ page: 1, pageSize: 50, ...filter })).items.map(({ isTest }) => isTest)
    const [toShip, needsAttention] = [{ toShip: true }, { needsAttention: true }]
    expect(await counts(live())).toEqual(all(0))
    expect([await listed(live(), toShip), await listed(live(), needsAttention)]).toEqual([[], []])

    await addOneOfEach(payForReal)
    expect(await counts(live())).toEqual(all(1))
    expect(await listed(live(), toShip)).toEqual([false])
    expect(await listed(live(), needsAttention)).toEqual([false, false, false])
    // The one of the demo data waits to be shipped too.
    expect(await counts(shop.services)).toEqual({ ...all(2), toShipCount: 3 })
    expect(await listed(shop.services, toShip)).toHaveLength(3)
    expect(await listed(shop.services, needsAttention)).toHaveLength(6)

    const number = (await shop.database.orders.findOne({ isLive: false }))?.number ?? ''
    for (const services of [live(), shop.services]) {
      expect((await listed(services)).toSorted()).toEqual([false, false, false, false, true, true, true, true, true])
      expect(await listed(services, { status: 'paid' })).toHaveLength(9)
      expect(await listed(services, { search: number })).toEqual([true])
    }
  })

  it.each([['a test order in a live shop', pay, live, /test order/], ['a real order in a test shop', payForReal, () => shop.services, /real money/]] as const)(
    'stops a refund of %s, before anything is written or asked', async (_, make, services, words) => {
      const { id } = await make()
      // With an open dispute, which would be read again for an order of the same mode.
      const dispute = { id: 'dp_1', isOpen: true, status: 'needs_response', amount: 100, currency: 'eur', dueBy: null, isRefundable: false }
      await set(id, { owedAmount: 100, disputes: [dispute] })
      const before = await stored(id)
      shop.stripe.requests.length = 0
      await expect(refund(services(), id)).rejects.toMatchObject({ code: 'order.wrong_status', message: expect.stringMatching(words) as string })
      const outside = { refundId: crypto.randomUUID(), amount: 100, reason: 'By bank transfer' }
      await expect(services().refunds.recordOutside(new ObjectId(id), outside, 'Admin')).rejects.toMatchObject({ code: 'order.wrong_status' })
      expect(await stored(id)).toEqual(before)
      expect(shop.stripe.requests).toEqual([])
    })

  it('keeps refunds on their way out of the job until the keys fit again', async () => {
    const [sent, unsent, unknown] = [await pay(), await pay(), await pay()]
    shop.stripe.refundStatus = 'pending'
    await refund(shop.services, sent.id)
    await refund(shop.services, unknown.id)
    shop.stripe.isDown = true
    await refund(shop.services, unsent.id)
    shop.stripe.isDown = false
    await set(unknown.id, { isLive: null })
    await live().refunds.finishPending()
    for (const { id } of [sent, unsent]) expect(await stored(id)).toMatchObject({ owedAmount: 0, refunds: [{ status: 'pending' }] })
    // Nobody knows its mode, so it is as before.
    expect(await stored(unknown.id)).toMatchObject({ owedAmount: 100, refunds: [{ status: 'failed' }] })
    expect(await shop.mailsTo(ALERTS)).toHaveLength(1)
    await shop.services.refunds.finishPending()
    expect((await stored(unsent.id)).refunds[0]?.stripeRefundId).toMatch(/^re_/)
  })

  it('does not send the same refund again with the other keys', async () => {
    const { id } = await pay()
    shop.stripe.isDown = true
    const refundId = crypto.randomUUID()
    const input = { refundId, amount: 100, reason: 'Late', restock: false }
    await shop.services.refunds.refund(new ObjectId(id), input, 'Admin')
    shop.stripe.isDown = false
    expect((await live().refunds.refund(new ObjectId(id), input, 'Admin')).refunds).toMatchObject([{ id: refundId, status: 'pending' }])
  })

  it('ends an unpaid test order in a live shop without an alert, and leaves one for real money alone in a test shop', async () => {
    const [test, real] = [await place(), await place()]
    Object.assign(shop.stripe.intents.get(real.intentId) ?? {}, { livemode: true })
    await set(real.id, { isLive: true, reservedUntil: new Date(0) })
    await set(test.id, { reservedUntil: new Date(0) })
    const lines: string[] = []
    const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line) => void lines.push(line) })
    await createServices({ ...shop, log }).payments.closeExpired()
    // Otherwise there would be an error every minute, until the live keys are back.
    expect(lines).toEqual([])
    expect((await stored(test.id)).status).toBe('cancelled')
    expect((await stored(real.id)).status).toBe('pendingPayment')
    expect(await real.stock()).toBe(7)
    const cancel = await real.customer.call(api.orders.cancel, { params: { id: real.id } })
    expect(cancel.error?.code).toBe('payment.unavailable')

    const other = await place()
    await set(other.id, { reservedUntil: new Date(0) })
    await live().payments.closeExpired()
    expect((await stored(other.id)).status).toBe('cancelled')
    expect(await other.stock()).toBe(10)
    expect((await stored(real.id)).status).toBe('cancelled')
    expect(await shop.mailsTo(ALERTS)).toEqual([])
  })
})

describe('delete-test-orders', () => {
  const run = (isReal = true, services = shop.services) => services.testOrders.delete(isReal)
  const NOTHING_KEPT = { live: [], unpaid: [], unknown: [], otherAccount: [], atBank: [], changed: [] }

  it('changes nothing until it is told to, and says the same before and after', async () => {
    const [paid, waiting] = [await pay(), await place()]
    await set(paid.id, { isLive: null })
    const all = async () => Promise.all([shop.database.orders, shop.database.products, shop.database.mails].map((collection) => collection.find().sort({ _id: 1 }).toArray()))
    const before = await all()
    shop.stripe.requests.length = 0
    const plan = await run(false)
    expect(await all()).toEqual(before)
    expect(shop.stripe.requests.filter((request) => !request.startsWith('GET '))).toHaveLength(0)
    expect(describeReport(plan).join()).toContain('--yes')
    const done = await run()
    expect(done).toEqual({ ...plan, isReal: true })
    expect(done).toEqual({ isReal: true, deleted: [paid.number, waiting.number], restocked: [paid.number, waiting.number], kept: NOTHING_KEPT, realCount: 0, isLive: false, isInterrupted: false, problem: null })
    expect(await numbers()).toEqual([])
  })

  it('returns the goods once: not those that a customer has, and not those that are back', async () => {
    const [paid, shipped, canceled, waiting, shown] = [await pay(), await pay(), await place(), await place(), await demo()]
    const admin = await shop.admin()
    await admin.call(api.admin.shipOrder, { params: { id: shipped.id }, body: { carrier: 'GLS', trackingNumber: '' } })
    await canceled.customer.call(api.orders.cancel, { params: { id: canceled.id } })
    expect((await run()).deleted).toHaveLength(5)
    expect(await numbers()).toEqual([])
    expect(await Promise.all([paid, shipped, canceled, waiting, shown].map(({ stock }) => stock()))).toEqual([10, 7, 10, 10, 7])
    expect(shop.stripe.intents.get(waiting.intentId)?.status).toBe('canceled')
    expect(await run()).toMatchObject({ deleted: [], restocked: [] })
  })

  it('never deletes a real order, one that Stripe does not know, or one without a payment, with whatever keys', async () => {
    const [real, old, unpaid] = [await payForReal(), await pay(), await place()]
    await set(old.id, { isLive: null })
    shop.stripe.intents.delete(old.intentId)
    await set(unpaid.id, { paymentIntentId: null, isLive: null })
    for (const services of [shop.services, live()]) {
      expect(await run(true, services)).toMatchObject({ deleted: [], realCount: 1, kept: { ...NOTHING_KEPT, unknown: [old.number], unpaid: [unpaid.number] } })
    }
    expect(await numbers()).toEqual([real.number, old.number, unpaid.number])
  })

  it('believes Stripe and not the stored mode', async () => {
    const real = await payForReal()
    await set(real.id, { isLive: false })
    // Test keys do not know the payment, although it is marked as a test.
    expect((await run()).kept).toEqual({ ...NOTHING_KEPT, otherAccount: [real.number] })
    expect((await run(false, live())).kept).toEqual({ ...NOTHING_KEPT, live: [real.number] })
    expect((await stored(real.id)).isLive).toBe(false)
    expect((await run(true, live())).kept).toEqual({ ...NOTHING_KEPT, live: [real.number] })
    expect((await stored(real.id)).isLive).toBe(true)
  })

  it('finds an order from before the field with the test keys, and leaves it alone with the live ones', async () => {
    const { id, number } = await pay()
    await shop.database.orders.updateOne({ _id: new ObjectId(id) }, { $unset: { isLive: 1 } })
    expect((await run(true, live())).kept.unknown).toEqual([number])
    expect((await run()).deleted).toEqual([number])
  })

  it('deletes with live keys what is marked as a test and not known to them', async () => {
    const [paid, waiting] = [await pay(), await place()]
    expect((await run(true, live())).deleted).toEqual([paid.number, waiting.number])
    expect(await waiting.stock()).toBe(10)
  })

  it('deletes an order that a customer withdrew from, with its statement, and keeps the pages that it names', async () => {
    const { services, database } = shop
    const admin = await shop.admin()
    for (const slug of ORDER_POLICY_SLUGS) await services.policies.publish(slug, { text: `The page ${slug}.`, baseVersion: 0 }, 'Admin')
    const [unsent, shipped] = [await pay(), await pay()]
    const policies = await services.policies.currentForOrder()
    for (const { id } of [unsent, shipped]) await set(id, { policies })
    await admin.call(api.admin.shipOrder, { params: { id: shipped.id }, body: { carrier: 'GLS' } })
    for (const { id, customer } of [unsent, shipped]) {
      expect((await customer.call(api.orders.withdraw, { params: { id }, body: { productIds: null } })).status).toBe(200)
    }
    const pages = await database.policyVersions.find().toArray()
    expect(pages.length).toBeGreaterThan(0)
    expect((await services.overview.get()).withdrawalCount).toBe(2)

    // In a live shop they cannot be paid back, but an admin can close the statement.
    const { withdrawals: [statement] = [] } = await stored(shipped.id)
    const closed = await live().withdrawals.close(new ObjectId(shipped.id), { statedAt: statement?.statedAt.toISOString() ?? '' }, 'Admin')
    expect(closed.withdrawals).toMatchObject([{ isOpen: false, closedBy: 'Admin' }])

    expect(await run()).toMatchObject({ deleted: [unsent.number, shipped.number], restocked: [unsent.number] })
    expect([await unsent.stock(), await shipped.stock()]).toEqual([10, 7])
    expect((await services.overview.get()).withdrawalCount).toBe(0)
    expect(await database.policyVersions.find().toArray()).toEqual(pages)
  })

  it('never deletes a real order that a customer withdrew from', async () => {
    const { id, number, customer } = await payForReal()
    await customer.call(api.orders.withdraw, { params: { id }, body: { productIds: null } })
    const before = await stored(id)
    expect(await run(true, live())).toMatchObject({ deleted: [], realCount: 1 })
    expect(await run()).toMatchObject({ deleted: [], realCount: 1 })
    expect(await numbers()).toEqual([number])
    expect(await stored(id)).toEqual(before)
  })

  it('leaves an order alone that a bank works on', async () => {
    const [known, unheard] = [await place(), await place()]
    shop.stripe.setIntent(known.intentId, 'processing')
    expect((await run(false)).kept.atBank).toEqual([known.number])
    // The customer agrees to the debit at the last moment.
    const { payments } = shop.services
    const close = payments.closeUnpaid.bind(payments)
    vi.spyOn(payments, 'closeUnpaid').mockImplementation((...args) => {
      shop.stripe.setIntent(unheard.intentId, 'processing')
      return close(...args)
    })
    expect(await run()).toMatchObject({ deleted: [], kept: { atBank: [known.number, unheard.number] } })
    expect(await numbers()).toEqual([known.number, unheard.number])
  })

  it('deletes an order that is paid at the last moment, and its goods are back once', async () => {
    const { intentId, stock } = await place()
    shop.stripe.beforeAnswer = (request) => {
      if (request === `GET /v1/payment_intents/${intentId}`) shop.stripe.setIntent(intentId, 'succeeded')
      return Promise.resolve()
    }
    expect((await run()).deleted).toHaveLength(1)
    expect(await stock()).toBe(10)
  })

  it('lets the goods go back once when an admin returns them at the same moment', async () => {
    const { id, stock } = await pay()
    const { store } = shop.services
    const giveBack = store.returnStock.bind(store)
    let other: { done: Promise<unknown> } | null = null
    vi.spyOn(store, 'returnStock').mockImplementationOnce(async (lines, session) => {
      await giveBack(lines, session)
      const input = { refundId: crypto.randomUUID(), amount: 100, reason: 'Late', restock: true }
      other = await shop.startMeanwhile(() => shop.services.refunds.refund(new ObjectId(id), input, 'Admin').catch(() => null))
    })
    await run()
    await (other as { done: Promise<unknown> } | null)?.done
    expect(await stock()).toBe(10)

    const second = await pay()
    const { testOrders, refunds } = shop.services
    // The other way round: the goods are back since the command has read the order.
    shop.stripe.beforeAnswer = async (request) => {
      if (request !== `GET /v1/payment_intents/${second.intentId}`) return
      shop.stripe.beforeAnswer = null
      await refunds.refund(new ObjectId(second.id), { refundId: crypto.randomUUID(), amount: 100, reason: 'Late', restock: true }, 'Admin')
    }
    expect((await testOrders.delete(true)).deleted).toEqual([second.number])
    expect(await second.stock()).toBe(10)
  })

  it('does the rest in the next run when Stripe or the server stopped in between', async () => {
    const [first, second] = [await place(), await place()]
    shop.stripe.beforeAnswer = (request) => {
      shop.stripe.isDown ||= request.endsWith(`${second.intentId}/cancel`)
      if (request.endsWith(`${first.intentId}/cancel`)) shop.stripe.isDown = true
      return Promise.resolve()
    }
    const stopped = await run()
    expect(stopped).toMatchObject({ deleted: [first.number], isInterrupted: true })
    expect(describeReport(stopped).join()).toContain('Stripe did not answer as expected (StripeAPIError)')
    Object.assign(shop.stripe, { isDown: false, beforeAnswer: null })
    // The server stops after the order was closed.
    const { payments } = shop.services
    const close = payments.closeUnpaid.bind(payments)
    vi.spyOn(payments, 'closeUnpaid').mockImplementationOnce(async (...args) => {
      await close(...args)
      throw new Error('The server stops here')
    })
    await expect(run()).rejects.toThrow('stops here')
    expect((await stored(second.id)).status).toBe('cancelled')
    expect((await run()).deleted).toEqual([second.number])
    expect(await Promise.all([first.stock(), second.stock()])).toEqual([10, 10])
  })

  it.each([
    [401, 'StripeAuthenticationError', 'Stripe does not accept STRIPE_SECRET_KEY'], [403, 'StripePermissionError', 'lacks a right'],
    [500, 'StripeAPIError', 'Stripe did not answer as expected'],
  ])('says why it stopped when Stripe answers %i, without the words of Stripe', async (downStatus, type, words) => {
    const { number } = await pay()
    Object.assign(shop.stripe, { isDown: true, downStatus, downMessage: 'Invalid API Key provided: sk_test_stand_in' })
    const report = await run()
    expect(report).toMatchObject({ deleted: [], isInterrupted: true, problem: { type } })
    const text = describeReport(report).join('\n')
    expect(text).toContain(words)
    expect(text).toContain(`(${type}`)
    expect(text).not.toMatch(/sk_test|Invalid API/)
    expect(await numbers()).toEqual([number])
  })

  it('names every order, however many they are, and the kind of the keys', async () => {
    const report = await run(false)
    const many = Array.from({ length: 45 }, (_, index) => String(200_000 + index))
    const text = describeReport({ ...report, deleted: many, restocked: many, kept: { ...report.kept, unknown: many } })
    expect(text.filter((line) => line.includes(many.join(', ')))).toHaveLength(3)
    expect(text[0]).toBe('STRIPE_SECRET_KEY is a test key.')
    expect(describeReport(await run(false, live()))[0]).toBe('STRIPE_SECRET_KEY is a live key.')
  })

  it('goes on when another run deletes an order while Stripe is asked about it', async () => {
    const [gone, next] = [await pay(), await pay()]
    await set(gone.id, { isLive: null })
    shop.stripe.beforeAnswer = async (request) => {
      if (request === `GET /v1/payment_intents/${gone.intentId}`) await shop.database.orders.deleteOne({ _id: new ObjectId(gone.id) })
    }
    expect(await run()).toMatchObject({ deleted: [next.number], kept: { changed: [gone.number] }, isInterrupted: false })
  })

  it('looks once more when it deletes: an order that became a real one or is gone is left alone', async () => {
    const [real, gone] = [await pay(), await pay()]
    const { payments } = shop.services
    const close = payments.closeUnpaid.bind(payments)
    vi.spyOn(payments, 'closeUnpaid').mockImplementation(async (id, ...rest) => {
      if (id.toHexString() === gone.id) await shop.database.orders.deleteOne({ _id: id })
      else await set(real.id, { isLive: true })
      return close(id, ...rest)
    })
    expect(await run()).toMatchObject({ deleted: [], kept: { changed: [real.number, gone.number] } })
    expect(await numbers()).toEqual([real.number])
    expect(await real.stock()).toBe(7)
  })

  it('may run twice at once', async () => {
    const orders = [await pay(), await place(), await pay()]
    const reports = await Promise.all([run(), run(true, createServices({ ...shop, log: createLog(shop.config) }))])
    expect(reports.flatMap(({ deleted }) => deleted).toSorted()).toEqual(orders.map(({ number }) => number))
    expect(await Promise.all(orders.map(({ stock }) => stock()))).toEqual([10, 10, 10])
  })

  it('keeps accounts, reviews and waiting emails', async () => {
    const { id, customer } = await pay()
    const productId = (await stored(id)).lines[0]?.productId.toHexString() ?? ''
    await customer.call(api.catalog.saveReview, { params: { id: productId }, body: { rating: 5, comment: 'Good' } })
    const mails = await shop.mailsTo(customer.email)
    expect(mails).not.toEqual([])
    await run()
    expect(await shop.mailsTo(customer.email)).toEqual(mails)
    expect(await shop.database.reviews.countDocuments({ productId: new ObjectId(productId) })).toBe(1)
    expect(await shop.database.users.countDocuments({ email: customer.email })).toBe(1)
  })

  it('is a command that only acts with --yes, and names orders but no customer', async () => {
    const { number, customer } = await pay()
    const plan = await runCommand(shop, ['delete-test-orders'])
    expect(plan.text).toContain(`Would delete 1 test and demo orders: ${number}`)
    expect(plan.text).toContain('STRIPE_SECRET_KEY is a test key.')
    const mistyped = await runCommand(shop, ['delete-test-orders', '--Yes'])
    expect(mistyped).toMatchObject({ code: 1, text: expect.stringContaining('Commands for the shop') as string })
    Object.assign(shop.stripe, { isDown: true, downStatus: 401 })
    const interrupted = await runCommand(shop, ['delete-test-orders', '--yes'])
    expect(interrupted).toMatchObject({ code: 1, text: expect.stringContaining('Stripe does not accept STRIPE_SECRET_KEY') as string })
    shop.stripe.isDown = false
    expect(await numbers()).toEqual([number])
    const done = await runCommand(shop, ['delete-test-orders', '--yes'])
    expect(done.text).toContain(`Deleted 1 test and demo orders: ${number}`)
    expect([plan.code, done.code]).toEqual([0, 0])
    expect(`${plan.text}${done.text}`).not.toMatch(new RegExp(`${customer.email}|Anna|Kiss|pi_|sk_`))
    expect(await numbers()).toEqual([])
  })
})
