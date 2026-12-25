import type { Collection, Document, Filter } from 'mongodb'
import { ObjectId } from 'mongodb'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { HAS_OPEN_DISPUTE, HAS_OWED_REFUND } from '../src/orders/order.store.ts'
import { TestShop } from './support/shop.ts'

let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open()
})
afterAll(() => shop[Symbol.asyncDispose]())

/** The names of the indexes that MongoDB would use. Without one it reads the whole collection. */
const indexesFor = async <T extends Document>(collection: Collection<T>, filter: Filter<T>): Promise<string[]> =>
  [...JSON.stringify((await collection.find(filter).explain()).queryPlanner).matchAll(/"indexName":"([^"]+)"/g)].map(([, name = '']) => name)

it('finds the orders that wait for something without reading all of them', async () => {
  const { orders } = shop.database
  expect(await indexesFor(orders, { reservedUntil: { $lt: new Date() } })).toEqual(['reservedUntil_1'])
  expect(await indexesFor(orders, { paymentIntentId: 'pi_1' })).toEqual(['paymentIntentId_1'])
  expect(await indexesFor(orders, { 'refunds.status': 'pending' })).toEqual(['refunds.status_1'])
  expect((await indexesFor(orders, { $and: [{ $or: [HAS_OPEN_DISPUTE, HAS_OWED_REFUND] }] })).sort()).toEqual(['disputes.isOpen_1', 'owedAmount_1'])
})

it('can find the review of a customer with the index that allows only one', async () => {
  expect(await indexesFor(shop.database.reviews, { productId: new ObjectId(), userId: new ObjectId() })).toContain('productId_1_userId_1')
})

it('leaves out what is empty, so that many orders can have no payment and many reviews no author', async () => {
  const productId = new ObjectId()
  const review = () => ({ _id: new ObjectId(), productId, userId: null, author: 'Former customer', rating: 5, comment: '', updatedAt: new Date() })
  await shop.database.reviews.insertMany([review(), review()])
  const userId = new ObjectId()
  await shop.database.reviews.insertOne({ ...review(), userId })
  await expect(shop.database.reviews.insertOne({ ...review(), userId })).rejects.toMatchObject({ code: 11000 })
})
