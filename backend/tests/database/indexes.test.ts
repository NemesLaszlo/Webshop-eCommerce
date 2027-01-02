import { api } from '@webshop/shared'
import type { Collection, Document, Filter } from 'mongodb'
import { ObjectId } from 'mongodb'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { OrderDocument } from '../../src/models/orders/order.document.ts'
import { oldOrdersWithoutAccount } from '../../src/services/orders/oldOrder.service.ts'
import { givenUpOrdersOf } from '../../src/services/orders/order.service.ts'
import { HAS_OPEN_DISPUTE, HAS_OWED_REFUND, HAS_WITHDRAWAL_TO_PAY_BACK } from '../../src/services/orders/order.store.ts'
import { openPayments } from '../../src/services/payments/eventCatchUp.service.ts'
import { ADDRESS, TestShop } from '../support/shop.ts'

let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open()
})
afterAll(() => shop[Symbol.asyncDispose]())

/** The names of the indexes that MongoDB uses, not of those that it only considered. Without one it reads the whole collection. */
const indexesFor = async <T extends Document>(collection: Collection<T>, filter: Filter<T>): Promise<string[]> => {
  const { queryPlanner } = (await collection.find(filter).explain()) as { queryPlanner: { winningPlan: object } }
  return [...JSON.stringify(queryPlanner.winningPlan).matchAll(/"indexName":"([^"]+)"/g)].map(([, name = '']) => name)
}

it('finds the orders that wait for something without reading all of them', async () => {
  const { orders } = shop.database
  expect(await indexesFor(orders, { reservedUntil: { $lt: new Date() } })).toEqual(['reservedUntil_1'])
  expect(await indexesFor(orders, { paymentIntentId: 'pi_1' })).toEqual(['paymentIntentId_1'])
  expect(await indexesFor(orders, openPayments(['pi_1', 'pi_2']))).toEqual(['paymentIntentId_1'])
  expect(await indexesFor(orders, { 'refunds.status': 'pending' })).toEqual(['refunds.status_1'])
  expect(await indexesFor(orders, HAS_WITHDRAWAL_TO_PAY_BACK)).toEqual(['withdrawals.isOpen_1'])
  expect((await indexesFor(orders, { $and: [{ $or: [HAS_OPEN_DISPUTE, HAS_OWED_REFUND, HAS_WITHDRAWAL_TO_PAY_BACK] }] })).sort())
    .toEqual(['disputes.isOpen_1', 'owedAmount_1', 'withdrawals.isOpen_1'])
})

it('finds old uploads without reading the newer ones', async () => {
  expect(await indexesFor(shop.database.uploads, { createdAt: { $lt: new Date() } })).toEqual(['createdAt_1'])
})

it('counts the orders that a customer gave up without reading those of others or older ones', async () => {
  // MongoDB tries the possible indexes for a moment, so there has to be a difference.
  const cancelled = (id: ObjectId, index: number, createdAt = new Date()) => ({
    _id: new ObjectId(), number: `x${index}`, checkoutId: String(index), customer: { id }, status: 'cancelled', cancelReason: 'expired', refunds: [],
    createdAt, totals: { total: 1 }, refundedAmount: 0,
  }) as unknown as OrderDocument
  const customerId = new ObjectId()
  const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60_000)
  await shop.database.orders.insertMany([
    ...Array.from({ length: 300 }, (_, index) => cancelled(index < 3 ? customerId : new ObjectId(), index)),
    ...Array.from({ length: 300 }, (_, index) => cancelled(customerId, 300 + index, lastWeek)),
  ])
  expect(await indexesFor(shop.database.orders, givenUpOrdersOf(customerId))).toEqual(['customer.id_1_createdAt_-1'])
  await shop.database.orders.deleteMany({})
})

it('finds old orders of deleted accounts without reading the newer ones', async () => {
  const { orders } = shop.database
  const order = (index: number, createdAt: Date) =>
    ({ _id: new ObjectId(), number: `y${index}`, checkoutId: String(index), customer: { id: new ObjectId() }, createdAt, totals: { total: 1 }, refundedAmount: 0 }) as unknown as OrderDocument
  await orders.insertMany(Array.from({ length: 300 }, (_, index) => order(index, new Date(index < 3 ? '2017-05-01' : '2026-05-01'))))
  const pipeline = oldOrdersWithoutAccount(new Date('2018-01-01'))
  expect(await orders.aggregate(pipeline).toArray()).toHaveLength(3)

  interface Stage { $cursor?: { queryPlanner: { winningPlan: object }; executionStats: { totalDocsExamined: number } }; indexesUsed?: string[] }
  const { stages } = (await orders.aggregate(pipeline).explain('executionStats')) as { stages: Stage[] }
  const search = stages.find(({ $cursor }) => $cursor)?.$cursor
  expect(JSON.stringify(search?.queryPlanner.winningPlan)).toContain('"indexName":"createdAt_-1"')
  expect(search?.executionStats.totalDocsExamined).toBe(3)
  expect(stages.find(({ indexesUsed }) => indexesUsed)?.indexesUsed).toEqual(['_id_'])
  await orders.deleteMany({})
})

it('finds the links to an address and those of an account without reading all of them', async () => {
  expect(await indexesFor(shop.database.emailLinks, { email: 'a@example.com' })).toEqual(['email_1'])
  expect(await indexesFor(shop.database.emailLinks, { userId: new ObjectId() })).toEqual(['userId_1'])
})

it('finds the newest version of a page without reading or sorting the others', async () => {
  const { policyVersions } = shop.database
  await policyVersions.insertMany(Array.from({ length: 50 }, (_, index) => ({
    _id: new ObjectId(), slug: index % 2 ? 'terms' as const : 'returns' as const, version: index + 1, text: 'Text', isDemo: false, publishedAt: new Date(), publishedBy: 'Admin',
  })))
  const { executionStats } = (await policyVersions.find({ slug: 'terms' }).sort({ version: -1 }).limit(1).explain('executionStats')) as {
    executionStats: { totalDocsExamined: number }
  }
  expect(executionStats.totalDocsExamined).toBe(1)
  expect(await indexesFor(policyVersions, { slug: 'terms', version: 2 })).toEqual(['slug_1_version_1'])
})

it('can find the review of a customer with the index that allows only one', async () => {
  expect(await indexesFor(shop.database.reviews, { productId: new ObjectId(), userId: new ObjectId() })).toEqual(['productId_1_userId_1'])
})

it('leaves out what is empty, so that many orders can have no payment and many reviews no author', async () => {
  for (let i = 0; i < 2; i++) {
    const items = [{ productId: (await shop.product()).id, quantity: 1 }]
    const { status, data } = await (await shop.customer()).call(api.orders.create, {
      body: { checkoutId: crypto.randomUUID(), items, shippingAddress: ADDRESS, expectedTotal: 3_490 },
    })
    expect([status, data.status]).toEqual([200, 'pendingPayment'])
  }
  expect(await shop.database.orders.countDocuments({ paymentIntentId: null })).toBe(2)

  const productId = new ObjectId()
  const review = () => ({ _id: new ObjectId(), productId, userId: null, author: 'Former customer', rating: 5, comment: '', updatedAt: new Date() })
  await shop.database.reviews.insertMany([review(), review()])
  const userId = new ObjectId()
  await shop.database.reviews.insertOne({ ...review(), userId })
  await expect(shop.database.reviews.insertOne({ ...review(), userId })).rejects.toMatchObject({ code: 11000 })
})
