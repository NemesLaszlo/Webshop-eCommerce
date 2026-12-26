import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { imageUrl } from '@webshop/shared'
import { Binary, ObjectId } from 'mongodb'
import sharp from 'sharp'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { migrate } from '../src/database/migrations.ts'
import { createLog } from '../src/log.ts'
import type { FileStore } from '../src/storage/fileStore.ts'
import { TestShop } from './support/shop.ts'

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

  expect(await images.find().sort({ _id: 1 }).toArray()).toEqual(old.map(({ _id }) => ({ _id, usedAt, isDeleting: false })))
  for (const { _id } of old) {
    for (const size of ['small', 'large'] as const) {
      expect(await (await shop.visitor().fetch(imageUrl(_id.toHexString(), size))).text()).toBe(`${size} ${_id.toHexString()}`)
    }
  }
})

it('goes on where it was interrupted, and can run again', async () => {
  const [first, second] = [createOldImage(), createOldImage()]
  await images.insertMany([first, second])
  let count = 0
  const failing: FileStore = {
    save: async (name, content) => {
      // The large one of the second picture.
      if (++count === 4) throw new Error('The server stopped')
      await shop.files.save(name, content)
    },
    read: (name) => shop.files.read(name),
    delete: (name) => shop.files.delete(name),
  }
  await expect(migrate(shop.database, failing, log)).rejects.toThrow('The server stopped')
  // Nothing is gone from the database that is not in the storage.
  expect(await images.findOne({ _id: second._id })).toMatchObject({ small: second.small, large: second.large })

  // A picture of today, and one that is just being deleted.
  const { id } = await shop.services.images.add(await sharp({ create: { width: 5, height: 5, channels: 3, background: 'red' } }).png().toBuffer())
  const deleting = { _id: new ObjectId(), usedAt, isDeleting: true }
  await images.insertOne(deleting)
  const all = () => images.find().sort({ _id: 1 }).toArray()
  await migrate(shop.database, shop.files, log)
  const after = await all()
  expect(after).toContainEqual(deleting)
  expect(after).toContainEqual({ _id: second._id, usedAt, isDeleting: false })
  expect(after.filter((image) => image.small ?? image.large)).toEqual([])
  expect(String(await shop.files.read(`images/${second._id.toHexString()}-large.webp`))).toBe(`large ${second._id.toHexString()}`)

  const files = () => readdir(join(shop.folder, 'images'))
  const before = await files()
  await forgetMigration()
  await migrate(shop.database, shop.files, log)
  expect([await all(), await files()]).toEqual([after, before])
  expect((await shop.visitor().fetch(imageUrl(id, 'small'))).status).toBe(200)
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
