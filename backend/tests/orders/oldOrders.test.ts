import { api, type OrderEventType } from '@webshop/shared'
import { ObjectId, type AggregationCursor, type UpdateFilter } from 'mongodb'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLog } from '../../src/log.ts'
import type { OrderDocument } from '../../src/models/orders/order.document.ts'
import { startOfKeptYears } from '../../src/services/orders/oldOrder.service.ts'
import { SHOP_REASONS } from '../../src/services/payments/refund.service.ts'
import { createJobs, createServices } from '../../src/services.ts'
import { PASSWORD, TestShop, type TestClient } from '../support/shop.ts'

let shop: TestShop
let admin: TestClient
beforeAll(async () => {
  shop = await TestShop.open()
  admin = await shop.admin('Shop Admin')
})
afterAll(() => shop[Symbol.asyncDispose]())
beforeEach(async () => {
  await shop.database.orders.deleteMany({})
  Object.assign(shop.stripe, { refundStatus: 'succeeded', refundRefusal: null })
})
afterEach(() => vi.restoreAllMocks())

/** The first moment of this year, and of the oldest year that keeps its data with the default of 8. */
const year = new Date().getUTCFullYear()
const KEPT_SINCE = new Date(Date.UTC(year - 8, 0, 1))
const TOO_OLD = new Date(KEPT_SINCE.getTime() - 1)

const runJob = async (services = shop.services) => {
  const job = createJobs(services).find(({ name }) => name === 'remove-old-order-data')
  if (!job) throw new Error('The job is not on the schedule')
  await job.run()
}
/** The same shop with another number of years, and with a log that the test can read. */
const servicesWith = ({ years = 8, lines = [] as string[] }) => {
  const { database, files, cache, config } = shop
  const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line: string) => { lines.push(line) } })
  return createServices({ database, files, cache, log, config: { ...config, shop: { ...config.shop, keepOrderDataYears: years } } })
}

const stored = (id: ObjectId) => shop.services.store.get(id)
const change = (id: ObjectId, update: UpdateFilter<OrderDocument>) => shop.database.orders.updateOne({ _id: id }, update)
const deleteAccount = async (customer: TestClient) => {
  expect((await customer.call(api.account.delete, { body: { password: PASSWORD } })).status).toBe(204)
}
const refund = (id: ObjectId, amount: number, reason = 'Anna Kiss sent it back') =>
  admin.call(api.admin.refundOrder, { params: { id: id.toHexString() }, body: { refundId: crypto.randomUUID(), amount, reason, restock: false } })

/** Paid, shipped and delivered in the last moment of the last year that is too old. The account still exists. */
const oldOrder = async () => {
  const customer = await shop.customer()
  const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 2 }])
  await shop.pay(intentId)
  const params = { id: order.id }
  await admin.call(api.admin.shipOrder, { params, body: { carrier: 'GLS', trackingNumber: 'KISS-1011' } })
  await admin.call(api.admin.deliverOrder, { params })
  const id = new ObjectId(order.id)
  await change(id, { $set: { createdAt: TOO_OLD } })
  return { customer, id, intentId }
}
const oldOrderWithoutAccount = async () => {
  const placed = await oldOrder()
  await deleteAccount(placed.customer)
  return placed
}
/** Many of them, as copies of one. Each one has a customer of its own without an account, unless there is a `customerId`. */
const copies = async (count: number, customerId?: ObjectId) => {
  const { id } = await oldOrderWithoutAccount()
  const original = await stored(id)
  await shop.database.orders.deleteOne({ _id: id })
  const orders = Array.from({ length: count }, () => ({
    ...original, _id: new ObjectId(), number: crypto.randomUUID(), checkoutId: crypto.randomUUID(), paymentIntentId: null,
    customer: { ...original.customer, id: customerId ?? new ObjectId() },
  }))
  await shop.database.orders.insertMany(orders)
  return orders.map(({ _id }) => _id)
}
const countRemoved = () => shop.database.orders.countDocuments({ personalDataRemovedAt: { $ne: null } })

describe('what is removed', () => {
  it('is every trace of the person, and nothing that the books need', async () => {
    const { customer, id, intentId } = await oldOrder()
    await refund(id, 1_000)
    // One that Stripe refuses, and then somebody pays it back in the Dashboard.
    shop.stripe.refundRefusal = 'Your balance is too low.'
    await refund(id, 500)
    const inDashboard = { id: 're_dashboard', object: 'refund' as const, amount: 500, payment_intent: intentId, status: 'succeeded', failure_reason: null, metadata: {} }
    shop.stripe.refunds.set(inDashboard.id, inDashboard)
    await shop.stripe.sendEvent(shop.url, 'refund.created', inDashboard)
    await shop.stripe.sendEvent(shop.url, 'charge.dispute.created', shop.stripe.setDispute('dp_old', intentId, 'needs_response'))
    await shop.stripe.sendEvent(shop.url, 'charge.dispute.closed', shop.stripe.setDispute('dp_old', intentId, 'lost'))
    await change(id, { $set: { 'shippingAddress.line2': 'Door 4', 'shippingAddress.state': 'Pest', policies: { terms: 2, returns: null } } })
    const withdrawal = { statedAt: TOO_OLD, name: 'Anna Kiss', email: customer.email, isOpen: false, closedAt: TOO_OLD, closedBy: 'Shop Admin' }
    const withdrawals = [
      { ...withdrawal, isSignedIn: true, productIds: [new ObjectId()] }, { ...withdrawal, isSignedIn: false, productIds: null },
    ]
    await change(id, { $set: { withdrawals } })
    await deleteAccount(customer)
    const before = await stored(id)
    expect(before.paidWith).toEqual({ type: 'card', brand: 'visa', last4: '4242' })

    await runJob()
    const after = await stored(id)
    const events = [
      ['created', null, ''], ['paid', null, ''], ['shipped', 'Shop Admin', ''], ['delivered', 'Shop Admin', ''],
      ['refundRequested', 'Shop Admin', ''], ['refundSucceeded', null, ''],
      ['refundRequested', 'Shop Admin', ''], ['refundFailed', null, 'Your balance is too low.'],
      ['refundRequested', null, 'Made in the Stripe Dashboard'], ['refundSucceeded', null, ''],
      ['disputeOpened', null, 'fraudulent'], ['disputeClosed', null, 'lost'],
    ] as const
    expect(before.events).toHaveLength(events.length)
    // The whole document, so that nothing else can change unnoticed: amounts, lines, tax, number, dates and the id of the payment.
    expect(after).toEqual({
      ...before,
      customer: { id: before.customer.id, name: 'Removed', email: '' },
      shippingAddress: { name: 'Removed', line1: 'Removed', line2: '', postalCode: 'Removed', city: 'Removed', state: '', country: 'HU' },
      checkoutHash: '',
      paidWith: null,
      shipment: { carrier: 'GLS', trackingNumber: '', shippedAt: before.shipment?.shippedAt },
      refunds: before.refunds.map((entry, index) => ({ ...entry, reason: ['', '', 'Made in the Stripe Dashboard'][index] })),
      events: before.events.map(({ at }, index) => ({ type: events[index]?.[0], at, by: events[index]?.[1], note: events[index]?.[2] })),
      withdrawals: withdrawals.map((entry) => ({ ...entry, name: '', email: '' })),
      personalDataRemovedAt: expect.any(Date) as Date,
      updatedAt: expect.any(Date) as Date,
    })
    // Only texts that no random id can hold.
    expect(JSON.stringify(after)).not.toMatch(/kiss|person\d|fő utca|door 4|budapest|visa/i)
  })

  it('is also the name of a customer who canceled', async () => {
    const customer = await shop.customer()
    const { order } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    await customer.call(api.orders.cancel, { params: { id: order.id } })
    await deleteAccount(customer)
    const id = new ObjectId(order.id)
    await change(id, { $set: { createdAt: TOO_OLD } })
    expect((await stored(id)).events).toMatchObject([{ by: 'Anna Kiss' }, { type: 'cancelled', by: 'Anna Kiss' }])
    await runJob()
    expect(await stored(id)).toMatchObject({ status: 'cancelled', cancelReason: 'customer', shipment: null, events: [{ by: null }, { type: 'cancelled', by: null, note: 'Canceled by the customer.' }] })
  })

  it('is what Stripe said about a try to pay, but not why the order was canceled and the late money went back', async () => {
    const customer = await shop.customer()
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    const id = new ObjectId(order.id)
    const declined = shop.stripe.setIntent(intentId, 'requires_payment_method', 'The name Anna Kiss does not fit the card.')
    await shop.stripe.sendEvent(shop.url, 'payment_intent.payment_failed', declined)
    await customer.call(api.orders.cancel, { params: { id: order.id } })
    await shop.pay(intentId)
    await deleteAccount(customer)
    await change(id, { $set: { createdAt: TOO_OLD } })
    const before = await stored(id)
    expect(before).toMatchObject({ paymentError: 'The name Anna Kiss does not fit the card.', refunds: [{ status: 'succeeded' }] })

    await runJob()
    const reason = 'The payment arrived after the order was canceled.'
    const after = await stored(id)
    expect(after).toMatchObject({ paymentError: null, refunds: [{ reason }] })
    expect(after.events.map(({ type, note }) => [type, note])).toEqual([
      ['created', ''], ['paymentFailed', ''], ['cancelled', 'Canceled by the customer.'], ['refundRequested', reason], ['refundSucceeded', ''],
    ])
  })

  it('is also why money was paid back another way, but not that it was, nor what Stripe said about a refund', async () => {
    const { customer, id, intentId } = await oldOrder()
    shop.stripe.refundRefusal = 'The card is closed.'
    await refund(id, 1_000)
    shop.stripe.refundRefusal = null
    const body = { refundId: crypto.randomUUID(), amount: 1_000, reason: 'To the account of Anna Kiss' }
    expect((await admin.call(api.admin.settleRefund, { params: { id: id.toHexString() }, body })).status).toBe(200)
    const tooHigh = { id: 're_too_high', object: 'refund' as const, amount: 5_990, payment_intent: intentId, status: 'succeeded', failure_reason: null, metadata: {} }
    shop.stripe.refunds.set(tooHigh.id, tooHigh)
    await shop.stripe.sendEvent(shop.url, 'refund.created', tooHigh)
    await deleteAccount(customer)
    const before = await stored(id)

    await runJob()
    const after = await stored(id)
    expect(after.refunds[1]).toEqual({ ...before.refunds[1], reason: '' })
    expect(after.refunds[1]).toMatchObject({ amount: 1_000, isOutsideStripe: true })
    expect(after.events.slice(-3)).toMatchObject([
      { type: 'refundFailed', note: 'The card is closed.' }, { type: 'refundSucceeded', by: 'Shop Admin', note: '' }, { type: 'refundFailed', note: before.events.at(-1)?.note },
    ])
    expect(JSON.stringify(after)).not.toMatch(/kiss/i)
  })

  it('is not the note that the shop could not check at Stripe what was paid back another way', async () => {
    const { customer, id, intentId } = await oldOrder()
    shop.stripe.refundRefusal = 'The card is closed.'
    await refund(id, 1_000)
    // It was paid with the live keys of another account.
    await shop.database.orders.updateOne({ _id: id }, { $set: { isLive: true } })
    shop.stripe.intents.delete(intentId)
    const { stripe } = shop.config
    const { refunds } = createServices({ ...shop, config: { ...shop.config, stripe: { ...stripe, secretKey: 'sk_live_other' } }, log: createLog(shop.config) })
    await refunds.recordOutside(id, { refundId: crypto.randomUUID(), amount: 1_000, reason: 'To the account of Anna Kiss' }, 'Shop Admin')
    await deleteAccount(customer)
    await runJob()
    const { events, personalDataRemovedAt } = await stored(id)
    expect(personalDataRemovedAt).toEqual(expect.any(Date))
    expect(events.slice(-2)).toMatchObject([{ type: 'refundRequested', note: SHOP_REASONS.unchecked }, { type: 'refundSucceeded', note: '' }])
  })

  it('also goes when a refund failed and the bank took all of the money, because then nothing is owed', async () => {
    const { customer, id, intentId } = await oldOrder()
    shop.stripe.refundRefusal = 'The card is closed.'
    await refund(id, 1_000)
    await shop.stripe.sendEvent(shop.url, 'charge.dispute.closed', shop.stripe.setDispute('dp_all', intentId, 'lost'))
    await deleteAccount(customer)
    expect(await stored(id)).toMatchObject({ owedAmount: 1_000, personalDataRemovedAt: null })
    await runJob()
    expect((await stored(id)).personalDataRemovedAt).toBeInstanceOf(Date)
  })

  it('is also what the form needs to find the order, so nobody can withdraw from it any more', async () => {
    const { customer, id } = await oldOrderWithoutAccount()
    const { number: orderNumber } = await stored(id)
    const send = async (email: string) =>
      (await shop.visitor().call(api.orders.withdrawByNumber, { body: { name: 'Anna Kiss', orderNumber, email } })).status
    await runJob()
    const after = await stored(id)
    // What stands on the order now is no address, so nobody can send it.
    expect([await send(customer.email), await send(after.customer.email), await send(after.customer.name)]).toEqual([204, 400, 400])
    expect(await stored(id)).toEqual(after)
    expect(after.withdrawals).toEqual([])
  })

  it('is also the note of an event that the job does not know', async () => {
    const { id } = await oldOrderWithoutAccount()
    const event = { type: 'commented' as OrderEventType, at: TOO_OLD, by: 'Shop Admin', note: 'Anna Kiss called' }
    await change(id, { $push: { events: event } })
    await runJob()
    expect((await stored(id)).events.at(-1)).toEqual({ ...event, note: '' })
  })

  it('also goes from an order that the version before made without the new field', async () => {
    const { id } = await oldOrderWithoutAccount()
    await change(id, { $unset: { personalDataRemovedAt: 1 } })
    expect((await admin.call(api.admin.order, { params: { id: id.toHexString() } })).data.personalDataRemovedAt).toBeNull()
    await runJob()
    expect((await stored(id)).personalDataRemovedAt).toBeInstanceOf(Date)
  })
})

describe('what stays as it is', () => {
  it('is the order of an account that exists, however old, until the account is deleted', async () => {
    const { customer, id } = await oldOrder()
    await change(id, { $set: { createdAt: new Date('1990-01-01') } })
    const before = await stored(id)
    await runJob()
    expect(await stored(id)).toEqual(before)

    await deleteAccount(customer)
    await runJob()
    expect(await stored(id)).toMatchObject({ customer: { name: 'Removed' }, createdAt: new Date('1990-01-01') })
  })

  it('is the order of a blocked account', async () => {
    const { customer, id } = await oldOrder()
    await shop.database.users.updateOne({ _id: new ObjectId(customer.id) }, { $set: { isBlocked: true } })
    const before = await stored(id)
    await runJob()
    expect(await stored(id)).toEqual(before)
  })

  it('is an order from the first moment of the oldest year that is kept', async () => {
    const { id: old } = await oldOrderWithoutAccount()
    const { id: young } = await oldOrderWithoutAccount()
    await change(young, { $set: { createdAt: KEPT_SINCE } })
    const before = await stored(young)
    await runJob()
    expect(await stored(young)).toEqual(before)
    // One millisecond older.
    expect((await stored(old)).customer.name).toBe('Removed')
  })

  it.each<[string, Partial<OrderDocument>]>([
    ['is not paid', { status: 'pendingPayment' }],
    ['has to be shipped', { status: 'paid' }],
    ['has an open dispute', { disputes: [{ id: 'dp_1', isOpen: false }, { id: 'dp_2', isOpen: true }] }],
    ['still owes the customer money', { owedAmount: 1 }],
    ['still owes a part after the bank took the rest', {
      owedAmount: 5_990, lostAmount: 5_989, disputes: [{ id: 'dp_1', isOpen: false, status: 'lost', amount: 5_989, currency: 'eur', dueBy: null, isRefundable: false }],
    }],
    ['is to be paid back after its customer withdrew', {
      withdrawals: [{ statedAt: TOO_OLD, name: 'Anna Kiss', email: 'a@example.com', isSignedIn: true, productIds: null, isOpen: true, closedAt: null, closedBy: null }],
    }],
    ['has a refund on its way', {
      refundedAmount: 1, refunds: [{ id: 'r1', stripeRefundId: 're_1', amount: 1, status: 'pending', reason: 'Broken', createdAt: TOO_OLD }],
    }],
  ])('is an order that %s', async (_, open) => {
    const { id } = await oldOrderWithoutAccount()
    const { status, disputes, owedAmount, lostAmount = 0, refundedAmount, refunds, withdrawals = [] } = await stored(id)
    await change(id, { $set: open })
    const before = await stored(id)
    await runJob()
    expect(await stored(id)).toEqual(before)

    // The same order when nothing is open any more, so it was this that kept it.
    await change(id, { $set: { status, disputes, owedAmount, lostAmount, refundedAmount, refunds, withdrawals } })
    await runJob()
    expect((await stored(id)).personalDataRemovedAt).toBeInstanceOf(Date)
  })

  it('is an order whose refund starts while the job writes', async () => {
    const { id } = await oldOrderWithoutAccount()
    shop.stripe.refundStatus = 'pending'
    const lines: string[] = []
    const services = servicesWith({ lines })
    const { store } = services
    const original = store.change.bind(store)
    let rounds = 0
    vi.spyOn(store, 'change').mockImplementationOnce((orderId, edit) => original(orderId, async (order, session) => {
      const result = await edit(order, session)
      // The job has cleared its copy of the order but not written it yet.
      if (++rounds === 1) expect((await refund(id, 1_000)).status).toBe(200)
      return result
    }))
    await runJob(services)
    expect(rounds).toBe(2)
    // Nor is it counted.
    expect(lines).toEqual([])
    expect(await stored(id)).toMatchObject({
      customer: { name: 'Anna Kiss' }, personalDataRemovedAt: null, refunds: [{ amount: 1_000, status: 'pending', reason: 'Anna Kiss sent it back' }],
    })
  })
})

describe('the years', () => {
  it.each([
    ['2034-12-31T23:59:59.999Z', 8, '2026-01-01T00:00:00.000Z'],
    // An order of 2026 loses its data now.
    ['2035-01-01T00:00:00.000Z', 8, '2027-01-01T00:00:00.000Z'],
    // Already the next year in Budapest, but not in UTC.
    ['2035-01-01T00:30:00.000+01:00', 8, '2026-01-01T00:00:00.000Z'],
    ['2028-02-29T12:00:00.000Z', 1, '2027-01-01T00:00:00.000Z'],
    ['2026-07-01T00:00:00.000Z', 100, '1926-01-01T00:00:00.000Z'],
  ])('at %s with %i begin at %s', (now, years, start) => {
    expect(startOfKeptYears(new Date(now), years).toISOString()).toBe(start)
  })

  it('hold for data that is still there when the setting changes, and removed data does not come back', async () => {
    const { id: first } = await oldOrderWithoutAccount()
    await runJob(servicesWith({ years: 9 }))
    expect((await stored(first)).customer.name).toBe('Anna Kiss')
    await runJob(servicesWith({ years: 8 }))
    const removed = await stored(first)
    expect(removed.customer.name).toBe('Removed')

    const { id: lastYear } = await oldOrderWithoutAccount()
    await change(lastYear, { $set: { createdAt: new Date(Date.UTC(year - 2, 11, 31)) } })
    await runJob(servicesWith({ years: 100 }))
    expect((await stored(lastYear)).customer.name).toBe('Anna Kiss')
    await runJob(servicesWith({ years: 1 }))
    expect((await stored(lastYear)).customer.name).toBe('Removed')
    expect(await stored(first)).toEqual(removed)
  })

  it('are in the settings that the pages get', async () => {
    expect((await shop.visitor().call(api.shop.config, {})).data.keepOrderDataYears).toBe(8)
  })
})

describe('the job', () => {
  it('goes on where it was stopped, and changes nothing when it runs again', async () => {
    await copies(150)
    const { orders, db } = shop.database
    const { store } = shop.services
    const original = store.change.bind(store)
    const search = vi.spyOn(orders, 'aggregate')
    // MongoDB forgets the query during the first batch, so the job fails when it asks for the second one.
    vi.spyOn(store, 'change').mockImplementationOnce(async (id, edit) => {
      const cursor = search.mock.results[0]?.value as AggregationCursor
      await db.command({ killCursors: 'orders', cursors: [cursor.id] })
      return original(id, edit)
    })
    await expect(runJob()).rejects.toMatchObject({ codeName: 'CursorNotFound' })
    const removed = () => orders.find({ personalDataRemovedAt: { $ne: null } }).sort({ _id: 1 }).toArray()
    const afterFirstRun = await removed()
    expect(afterFirstRun).toHaveLength(100)

    await runJob()
    const afterSecondRun = await removed()
    expect(afterSecondRun).toHaveLength(150)
    expect(afterSecondRun).toEqual(expect.arrayContaining(afterFirstRun))
    await runJob()
    expect(await removed()).toEqual(afterSecondRun)
  })

  it('does not write an order twice when two servers run it at the same moment', async () => {
    await copies(20)
    const lines: string[] = []
    const servers = [servicesWith({ lines }), servicesWith({ lines })]
    const { promise: bothHaveTheList, resolve: go } = Promise.withResolvers<void>()
    let waiting = 0
    for (const { store } of servers) {
      const original = store.change.bind(store)
      // Nobody writes before both have found all 20 orders.
      vi.spyOn(store, 'change').mockImplementationOnce(async (id, edit) => {
        if (++waiting === servers.length) go()
        await bothHaveTheList
        return original(id, edit)
      })
    }
    await Promise.all(servers.map((services) => runJob(services)))
    expect(await countRemoved()).toBe(20)
    // Each order is counted by the server that cleared it. One that cleared none says nothing.
    const entries = lines.map((line) => JSON.parse(line) as { level: number; orderCount: number })
    expect(entries.every(({ level }) => level === 30)).toBe(true)
    expect(entries.reduce((sum, { orderCount }) => sum + orderCount, 0)).toBe(20)
  })

  it('gets through more than one batch, also behind many orders of accounts that exist', async () => {
    const customer = await shop.customer()
    const kept = await copies(250, new ObjectId(customer.id))
    await copies(250)
    const lines: string[] = []
    await runJob(servicesWith({ lines }))
    expect(await countRemoved()).toBe(250)
    expect(await shop.database.orders.countDocuments({ _id: { $in: kept }, 'customer.name': 'Anna Kiss', personalDataRemovedAt: null })).toBe(250)
    // How many, and nothing about whom.
    expect(lines.map((line) => JSON.parse(line) as object)).toMatchObject([{ level: 30, orderCount: 250 }])
    expect(lines.join()).not.toMatch(/kiss|@example/i)
  })

  it('goes on after an order that cannot be written', async () => {
    const [broken] = await copies(3)
    const lines: string[] = []
    const services = servicesWith({ lines })
    const { store } = services
    const original = store.change.bind(store)
    vi.spyOn(store, 'change').mockImplementation((id, edit) => (broken?.equals(id) ? Promise.reject(new Error('Refused')) : original(id, edit)))
    await runJob(services)
    expect(await countRemoved()).toBe(2)
    expect(lines.map((line) => JSON.parse(line) as object)).toMatchObject([{ level: 50, orderId: broken?.toHexString() }, { level: 30, orderCount: 2 }])
  })
})

describe('afterwards', () => {
  it('admins see when the data was removed, and neither the way to pay nor the receipt', async () => {
    const { id, intentId } = await oldOrderWithoutAccount()
    const params = { id: id.toHexString() }
    const payment = async () => (await admin.call(api.admin.orderPayment, { params })).data
    const before = await payment()
    expect(before.charge).toMatchObject({ paidWith: { last4: '4242' }, receiptUrl: `https://pay.stripe.com/receipts/${intentId}` })

    await runJob()
    const removedAt = (await stored(id)).personalDataRemovedAt?.toISOString()
    const { data: order } = await admin.call(api.admin.order, { params })
    expect(order).toMatchObject({ personalDataRemovedAt: removedAt, paidWith: null, paymentIntentId: intentId, shippingAddress: { country: 'HU' } })
    const { data: list } = await admin.call(api.admin.orders, { query: {} })
    expect(list.items).toMatchObject([{ id: params.id, personalDataRemovedAt: removedAt, customerName: 'Removed', customerEmail: '' }])
    expect(await payment()).toEqual({ ...before, charge: { ...before.charge, paidWith: null, receiptUrl: null } })
  })

  it('the order can still be paid back, without an email to nobody', async () => {
    const { id, intentId } = await oldOrderWithoutAccount()
    await runJob()
    const mailsBefore = await shop.database.mails.countDocuments()
    shop.stripe.refundRefusal = 'The card is closed.'
    await refund(id, 500)
    shop.stripe.refundRefusal = null
    const body = { refundId: crypto.randomUUID(), amount: 500, reason: 'Bank transfer' }
    expect((await admin.call(api.admin.settleRefund, { params: { id: id.toHexString() }, body })).data).toMatchObject({ refundedAmount: 500 })
    expect(await shop.database.mails.countDocuments()).toBe(mailsBefore)
    const { data } = await refund(id, 1_000, 'Late, but fair')
    expect(data).toMatchObject({ refundedAmount: 1_500, refunds: [{ status: 'failed' }, { status: 'succeeded', isOutsideStripe: true }, { status: 'succeeded' }] })
    expect([...shop.stripe.refunds.values()].filter((entry) => entry.payment_intent === intentId)).toHaveLength(1)
    expect(await shop.database.mails.countDocuments()).toBe(mailsBefore)
  })
})
