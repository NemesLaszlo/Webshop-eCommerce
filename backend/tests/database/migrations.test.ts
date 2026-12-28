import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { imageUrl } from '@webshop/shared'
import { Binary, ObjectId } from 'mongodb'
import sharp from 'sharp'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { withLease } from '../../src/database/lease.ts'
import { migrate } from '../../src/database/migrations.ts'
import { createLog } from '../../src/log.ts'
import type { OrderDocument } from '../../src/models/orders/order.document.ts'
import { TestShop } from '../support/shop.ts'

const shop = await TestShop.open()
afterAll(() => shop[Symbol.asyncDispose]())
const log = createLog(shop.config)

/** As the version before stored them. */
const images = shop.database.db.collection<{ _id: ObjectId; small?: Binary; large?: Binary; usedAt: Date; isDeleting?: boolean }>('images')
const usedAt = new Date('2026-12-25')
const createOldImage = () => {
  const _id = new ObjectId()
  return { _id, small: new Binary(Buffer.from(`small ${_id.toHexString()}`)), large: new Binary(Buffer.from(`large ${_id.toHexString()}`)), usedAt }
}
const stored = () => images.find().sort({ _id: 1 }).toArray()
const forgetMigration = () => shop.database.migrations.deleteOne({ _id: '2026-12-26-move-images-to-storage' })

beforeEach(async () => {
  await images.deleteMany({})
  await forgetMigration()
})

it('moves pictures out of the database, and they keep their addresses', async () => {
  // More than one batch.
  const old = Array.from({ length: 25 }, createOldImage)
  await images.insertMany(old)
  await migrate(shop.database, shop.files, log)

  expect(await stored()).toEqual(old.map(({ _id }) => ({ _id, usedAt, isDeleting: false })))
  for (const { _id } of old) {
    for (const size of ['small', 'large'] as const) {
      expect(await (await shop.visitor().fetch(imageUrl(_id.toHexString(), size))).text()).toBe(`${size} ${_id.toHexString()}`)
    }
  }
})

it('goes on where it was interrupted', async () => {
  const [first, second] = [createOldImage(), createOldImage()]
  await images.insertMany([first, second])
  const failing = shop.filesWith({
    save: async (name, content) => {
      if (name === `images/${second._id.toHexString()}-large.webp`) throw new Error('The server stopped')
      await shop.files.save(name, content)
    },
  })
  await expect(migrate(shop.database, failing, log)).rejects.toThrow('The server stopped')
  // Nothing is gone from the database that is not in the storage.
  expect(await stored()).toMatchObject([{ _id: first._id }, { _id: second._id, small: second.small, large: second.large }])

  await migrate(shop.database, shop.files, log)
  expect(await stored()).toEqual([first, second].map(({ _id }) => ({ _id, usedAt, isDeleting: false })))
  expect(String(await shop.files.read(`images/${second._id.toHexString()}-large.webp`))).toBe(`large ${second._id.toHexString()}`)
})

it('changes nothing when it runs again', async () => {
  await images.insertOne(createOldImage())
  await migrate(shop.database, shop.files, log)
  // A picture of the new version, and one that is just being deleted.
  await shop.services.images.add(await sharp({ create: { width: 5, height: 5, channels: 3, background: 'red' } }).png().toBuffer())
  await images.insertOne({ _id: new ObjectId(), usedAt, isDeleting: true })

  const state = async () => ({ documents: await stored(), files: await readdir(join(shop.folder, 'images')) })
  const afterFirstRun = await state()
  await forgetMigration()
  await migrate(shop.database, shop.files, log)
  expect(await state()).toEqual(afterFirstRun)
})

it('says once in the log that it waits for another server', async () => {
  const lines: string[] = []
  const { promise: hasWarned, resolve: warned } = Promise.withResolvers<void>()
  const waitingLog = createLog({ logLevel: 'warn', isProduction: true }, { write: (line) => {
    lines.push(line)
    warned()
  } })
  const { promise: otherIsDone, resolve: finishOther } = Promise.withResolvers<void>()
  const { promise: otherHasStarted, resolve: startOther } = Promise.withResolvers<void>()
  const other = withLease(shop.database, 'migrations', () => {
    startOther()
    return otherIsDone
  })
  await otherHasStarted
  const waiting = migrate(shop.database, shop.files, waitingLog)
  await hasWarned
  // Long enough to try a second time.
  await new Promise((resolve) => setTimeout(resolve, 700))
  finishOther()
  await Promise.all([other, waiting])
  expect(lines.map((line) => JSON.parse(line) as object)).toMatchObject([{ level: 40, msg: expect.stringContaining('Another server is migrating') as string }])
})

it('says of old orders that their personal data is still there, and leaves the others alone', async () => {
  const customer = await shop.customer()
  const items = [{ productId: (await shop.product()).id, quantity: 1 }]
  const old = new ObjectId((await shop.placeOrder(customer, items)).order.id)
  const removed = new ObjectId((await shop.placeOrder(customer, items)).order.id)
  const { orders, migrations } = shop.database
  const personalDataRemovedAt = new Date('2026-01-01')
  await orders.updateOne({ _id: old }, { $unset: { personalDataRemovedAt: 1 } })
  await orders.updateOne({ _id: removed }, { $set: { personalDataRemovedAt } })
  for (let i = 0; i < 2; i++) {
    await migrations.deleteOne({ _id: '2026-12-26-order-personal-data-removed-at' })
    await migrate(shop.database, shop.files, log)
    expect(await orders.findOne({ _id: old })).toHaveProperty('personalDataRemovedAt', null)
    expect(await orders.findOne({ _id: removed })).toHaveProperty('personalDataRemovedAt', personalDataRemovedAt)
  }
})

it('adds how an order was paid to old orders, and leaves the others alone', async () => {
  const customer = await shop.customer()
  const items = [{ productId: (await shop.product()).id, quantity: 1 }]
  const paid = await shop.placeOrder(customer, items)
  await shop.pay(paid.intentId)
  const old = await shop.placeOrder(customer, items)
  const { orders, migrations } = shop.database
  await orders.updateOne({ _id: new ObjectId(old.order.id) }, { $unset: { paidWith: 1 } })
  for (let i = 0; i < 2; i++) {
    await migrations.deleteOne({ _id: '2026-12-26-order-paid-with' })
    await migrate(shop.database, shop.files, log)
    expect(await orders.findOne({ _id: new ObjectId(old.order.id) })).toHaveProperty('paidWith', null)
    expect(await orders.findOne({ _id: new ObjectId(paid.order.id) })).toMatchObject({ paidWith: { type: 'card', brand: 'visa', last4: '4242' } })
  }
})

it('makes the links to email addresses expire, and leaves accounts as they are', async () => {
  const { email } = await shop.customer()
  const { emailLinks, migrations, users } = shop.database
  const account = await users.findOne({ email })
  await emailLinks.drop()
  for (let i = 0; i < 2; i++) {
    await migrations.deleteOne({ _id: '2026-12-26-email-links' })
    await migrate(shop.database, shop.files, log)
    const indexes = await emailLinks.indexes()
    expect(indexes.map(({ name }) => name).sort()).toEqual(['_id_', 'email_1', 'expiresAt_1', 'userId_1'])
    expect(indexes.find(({ name }) => name === 'expiresAt_1')).toMatchObject({ expireAfterSeconds: 0 })
  }
  expect(await users.findOne({ email })).toEqual(account)
})

it('gives orders of the version before a mode that is not known, and no failed tries', async () => {
  const customer = await shop.customer()
  const items = [{ productId: (await shop.product()).id, quantity: 1 }]
  const [first, second] = [await shop.placeOrder(customer, items), await shop.placeOrder(await shop.customer(), items)]
  const { orders, migrations } = shop.database
  const [old, known] = [new ObjectId(first.order.id), new ObjectId(second.order.id)]
  await orders.updateOne({ _id: old }, { $unset: { isLive: 1, failedChargeIds: 1 } })
  await orders.updateOne({ _id: known }, { $set: { failedChargeIds: ['ch_1'] } })
  const before = await orders.findOne({ _id: old })
  for (let i = 0; i < 2; i++) {
    await migrations.deleteOne({ _id: '2026-12-26-order-mode-and-tries' })
    await migrate(shop.database, shop.files, log)
    expect(await orders.findOne({ _id: old })).toEqual({ ...before, isLive: null, failedChargeIds: [] })
    expect(await orders.findOne({ _id: known })).toMatchObject({ isLive: false, failedChargeIds: ['ch_1'] })
  }
})

it('makes the collection for the events of Stripe, and keeps what is in it', async () => {
  const { db, stripeStatus, migrations } = shop.database
  await stripeStatus.drop()
  const migrateAgain = async () => {
    await migrations.deleteOne({ _id: '2026-12-26-stripe-status' })
    await migrate(shop.database, shop.files, log)
  }
  await migrateAgain()
  expect(await db.listCollections({ name: 'stripeStatus' }).toArray()).toHaveLength(1)
  const caughtUpTo = new Date('2026-12-26')
  await shop.services.stripeStatus.setCaughtUp(caughtUpTo)
  await migrateAgain()
  expect(await shop.services.stripeStatus.read()).toMatchObject({ caughtUpTo })
})

it('starts to count what banks took, and the database refuses to give away more than was paid', async () => {
  const customer = await shop.customer()
  const items = [{ productId: (await shop.product()).id, quantity: 1 }]
  const [first, second] = [await shop.placeOrder(customer, items), await shop.placeOrder(await shop.customer(), items)]
  const { orders, migrations } = shop.database
  const [old, lost] = [new ObjectId(first.order.id), new ObjectId(second.order.id)]
  const { total } = first.order.totals
  // As the version before stored them.
  const written = { disputes: [{ id: 'dp_1', isOpen: true }], refundedAmount: total, refunds: [{ id: 'r1', stripeRefundId: 're_1', amount: total, status: 'succeeded' as const, reason: '', createdAt: usedAt }] }
  await orders.updateOne({ _id: old }, { $set: written, $unset: { lostAmount: 1 } })
  await orders.updateOne({ _id: lost }, { $set: { lostAmount: 1_000 } })
  const before = await orders.findOne({ _id: old })
  for (let i = 0; i < 2; i++) {
    await migrations.deleteOne({ _id: '2026-12-26-order-lost-amount' })
    await migrate(shop.database, shop.files, log)
    // Nothing else of the order changes, the disputes and refunds neither.
    expect(await orders.findOne({ _id: old })).toEqual({ ...before, lostAmount: 0 })
    expect(await orders.findOne({ _id: lost })).toHaveProperty('lostAmount', 1_000)
  }

  const change = (values: Partial<OrderDocument>) => orders.updateOne({ _id: lost }, { $set: values })
  const refused = { code: 121 }
  await expect(change({ refundedAmount: total - 999 })).rejects.toMatchObject(refused)
  await expect(change({ refundedAmount: -1 })).rejects.toMatchObject(refused)
  // It would make room for a refund above the total.
  await expect(change({ refundedAmount: total + 1, lostAmount: -1 })).rejects.toMatchObject(refused)
  expect((await change({ refundedAmount: total - 1_000 })).modifiedCount).toBe(1)
  // An order of the version before, while both run.
  expect((await orders.updateOne({ _id: old }, { $unset: { lostAmount: 1 } })).modifiedCount).toBe(1)
  await expect(orders.updateOne({ _id: old }, { $set: { refundedAmount: total + 1 } })).rejects.toMatchObject(refused)
})

it('says of old orders that nobody withdrew, leaves the others alone, and makes the index', async () => {
  const customer = await shop.customer()
  const items = [{ productId: (await shop.product()).id, quantity: 1 }]
  const old = new ObjectId((await shop.placeOrder(customer, items)).order.id)
  const withdrawn = new ObjectId((await shop.placeOrder(customer, items)).order.id)
  const { migrations, orders } = shop.database
  const withdrawals = [{ statedAt: usedAt, name: 'Anna Kiss', email: 'a@example.com', isSignedIn: true, productIds: null, isOpen: true, closedAt: null, closedBy: null }]
  await orders.updateOne({ _id: old }, { $unset: { withdrawals: 1 } })
  await orders.updateOne({ _id: withdrawn }, { $set: { withdrawals } })
  await orders.dropIndex('withdrawals.isOpen_1')
  const before = await orders.findOne({ _id: old })
  for (let i = 0; i < 2; i++) {
    await migrations.deleteOne({ _id: '2026-12-26-order-withdrawals' })
    await migrate(shop.database, shop.files, log)
    expect(await orders.findOne({ _id: old })).toEqual({ ...before, withdrawals: [] })
    expect(await orders.findOne({ _id: withdrawn })).toHaveProperty('withdrawals', withdrawals)
    expect((await orders.indexes()).find(({ name }) => name === 'withdrawals.isOpen_1')).toMatchObject({
      partialFilterExpression: { 'withdrawals.isOpen': true, status: { $in: ['paid', 'shipped', 'delivered'] } },
    })
  }
})

it('makes room for the versions of the pages, and says of old orders that none were recorded', async () => {
  const customer = await shop.customer()
  const items = [{ productId: (await shop.product()).id, quantity: 1 }]
  const old = new ObjectId((await shop.placeOrder(customer, items)).order.id)
  const withVersions = new ObjectId((await shop.placeOrder(customer, items)).order.id)
  const { migrations, orders, policyVersions } = shop.database
  await orders.updateOne({ _id: old }, { $unset: { policies: 1 } })
  await orders.updateOne({ _id: withVersions }, { $set: { policies: { terms: 2, returns: null } } })
  await policyVersions.drop()
  for (let i = 0; i < 2; i++) {
    await migrations.deleteOne({ _id: '2026-12-26-policy-versions' })
    await migrate(shop.database, shop.files, log)
    expect(await policyVersions.indexes()).toMatchObject([{ name: '_id_' }, { name: 'slug_1_version_1', unique: true }])
    expect(await orders.findOne({ _id: old })).toHaveProperty('policies', null)
    expect(await orders.findOne({ _id: withVersions })).toHaveProperty('policies', { terms: 2, returns: null })
  }
})
