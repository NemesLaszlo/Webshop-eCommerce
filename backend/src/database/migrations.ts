import { ObjectId, type Binary } from 'mongodb'
import type { Logger } from 'pino'
import type { FileStore } from '../services/storage/fileStore.ts'
import type { Database } from './database.ts'
import { withLease } from './lease.ts'

interface Migration {
  /** Never changes once it is published: the name records that the migration ran. */
  name: string
  /** Must be safe to run again, in case the server stopped in the middle. */
  run: (database: Database, files: FileStore) => Promise<void>
}

/** The document disappears at the time in the field. */
const EXPIRES = { expireAfterSeconds: 0 }
const MONTH = 30 * 24 * 60 * 60

/**
 * Filters of indexes that leave out null. A query only uses such an index when its own condition is a part of the filter, which MongoDB
 * recognizes for these, but not for `$type`. `indexes.test.ts` checks the queries.
 */
const HAS_DATE = { $lt: new Date('9999-12-31') }
const HAS_TEXT = { $gt: '' }
const HAS_ID = { $gt: new ObjectId('0'.repeat(24)) }

/** Runs from the first to the last. A new one goes to the end. */
const MIGRATIONS: Migration[] = [
  {
    name: '2026-12-25-initial',
    run: async (database) => {
      const { db } = database
      const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((collection) => collection.name))
      // The rules that must hold even if the code has a mistake: nothing is sold that is not there, and nothing is paid back twice.
      const rules: Record<string, object> = {
        products: { $and: [{ stock: { $gte: 0 } }, { price: { $gte: 1 } }] },
        orders: { $expr: { $and: [{ $gte: ['$refundedAmount', 0] }, { $lte: ['$refundedAmount', '$totals.total'] }] } },
      }
      const names = [
        'users', 'sessions', 'passwordResets', 'products', 'images', 'reviews', 'orders', 'mails', 'counters', 'limits', 'jobLeases',
      ]
      for (const name of names) {
        if (!existing.has(name)) await db.createCollection(name)
        const validator = rules[name]
        if (validator) await db.command({ collMod: name, validator, validationLevel: 'strict', validationAction: 'error' })
      }
      await Promise.all([
        database.users.createIndex({ email: 1 }, { unique: true }),
        database.sessions.createIndex({ userId: 1 }),
        database.sessions.createIndex({ expiresAt: 1 }, EXPIRES),
        database.passwordResets.createIndex({ userId: 1 }),
        database.passwordResets.createIndex({ expiresAt: 1 }, EXPIRES),
        database.limits.createIndex({ expiresAt: 1 }, EXPIRES),
        database.products.createIndex({ slug: 1 }, { unique: true }),
        database.products.createIndex({ isActive: 1, category: 1, price: 1 }),
        database.products.createIndex({ isActive: 1, createdAt: -1 }),
        database.reviews.createIndex({ productId: 1, userId: 1 }, { unique: true, partialFilterExpression: { userId: HAS_ID } }),
        database.reviews.createIndex({ productId: 1, updatedAt: -1 }),
        database.reviews.createIndex({ userId: 1 }),
        database.orders.createIndex({ number: 1 }, { unique: true }),
        database.orders.createIndex({ 'customer.id': 1, checkoutId: 1 }, { unique: true }),
        database.orders.createIndex({ 'customer.id': 1, createdAt: -1 }),
        database.orders.createIndex({ status: 1, createdAt: -1 }),
        database.orders.createIndex({ createdAt: -1 }),
        database.orders.createIndex({ paidAt: 1 }),
        database.orders.createIndex({ paymentIntentId: 1 }, { unique: true, partialFilterExpression: { paymentIntentId: HAS_TEXT } }),
        // Only the few orders that wait for something are in these four.
        database.orders.createIndex({ reservedUntil: 1 }, { partialFilterExpression: { reservedUntil: HAS_DATE } }),
        database.orders.createIndex({ 'refunds.status': 1 }, { partialFilterExpression: { 'refunds.status': 'pending' } }),
        database.orders.createIndex({ 'disputes.isOpen': 1 }, { partialFilterExpression: { 'disputes.isOpen': true } }),
        database.orders.createIndex({ owedAmount: 1 }, { partialFilterExpression: { owedAmount: { $gt: 0 } } }),
        // An email that was given up holds an address and does not stay for good.
        database.mails.createIndex({ nextAttemptAt: 1 }, { expireAfterSeconds: MONTH }),
      ])
    },
  },
  {
    name: '2026-12-26-move-images-to-storage',
    // The version before cannot show a picture that has moved, so it has to be stopped first.
    run: async (database, files) => {
      const images = database.db.collection<{ _id: ObjectId; small?: Binary; large?: Binary; isDeleting?: boolean }>('images')
      await images.updateMany({ isDeleting: { $exists: false } }, { $set: { isDeleting: false } })
      // In small batches: MongoDB forgets a query when the next batch is not fetched within ten minutes.
      for await (const { _id, small, large } of images.find({ small: { $exists: true } }, { batchSize: 10 })) {
        for (const [size, content] of Object.entries({ small, large })) {
          if (content) await files.save(`images/${_id.toHexString()}-${size}.webp`, Buffer.from(content.buffer))
        }
        // Only now. When the server stops before, the next start copies the picture again.
        await images.updateOne({ _id }, { $unset: { small: 1, large: 1 } })
      }
    },
  },
  {
    name: '2026-12-26-order-paid-with',
    // The version before still makes orders without the field when it runs next to this one. `toOrderDTO` takes those for null.
    run: async ({ orders }) => {
      await orders.updateMany({ paidWith: { $exists: false } }, { $set: { paidWith: null } })
    },
  },
  {
    name: '2026-12-26-order-personal-data-removed-at',
    // As above: the mapper and `OldOrderService` take an order without the field for one that still has its data.
    run: async ({ orders }) => {
      await orders.updateMany({ personalDataRemovedAt: { $exists: false } }, { $set: { personalDataRemovedAt: null } })
    },
  },
  {
    name: '2026-12-26-email-links',
    // Makes the collection too. The version before does not know it. An account that it makes ends the links to that address all the same.
    run: async ({ emailLinks }) => {
      await Promise.all([
        emailLinks.createIndex({ email: 1 }),
        emailLinks.createIndex({ userId: 1 }),
        emailLinks.createIndex({ expiresAt: 1 }, EXPIRES),
      ])
    },
  },
  {
    name: '2026-12-26-order-lost-amount',
    // The version before makes orders without the field and keeps it where it is, so the rule takes a missing one for 0, as `orderMoney.ts` does.
    run: async ({ db, orders }) => {
      await orders.updateMany({ lostAmount: { $exists: false } }, { $set: { lostAmount: 0 } })
      const lostAmount = { $ifNull: ['$lostAmount', 0] }
      // What was paid back and what the bank took are never more than what was paid. Neither may be negative, or it would make room for the other.
      const validator = {
        $expr: { $and: [{ $gte: ['$refundedAmount', 0] }, { $gte: [lostAmount, 0] }, { $lte: [{ $add: ['$refundedAmount', lostAmount] }, '$totals.total'] }] },
      }
      await db.command({ collMod: 'orders', validator, validationLevel: 'strict', validationAction: 'error' })
    },
  },
  {
    name: '2026-12-26-policy-versions',
    // Makes the collection too, which the version before does not know. It still makes orders without `policies`, and they count as null.
    run: async ({ orders, policyVersions }) => {
      // Unique, so that two admins who publish at the same moment cannot both have the next version.
      await policyVersions.createIndex({ slug: 1, version: 1 }, { unique: true })
      await orders.updateMany({ policies: { $exists: false } }, { $set: { policies: null } })
    },
  },
  {
    name: '2026-12-26-stripe-status',
    // Its documents are found by the id and need no index. The version before does not know the collection.
    run: async ({ db }) => {
      if (!(await db.listCollections({ name: 'stripeStatus' }).hasNext())) await db.createCollection('stripeStatus')
    },
  },
  {
    name: '2026-12-26-order-withdrawals',
    // The version before still makes orders without the field, which count as orders without a statement. It keeps the field of the others.
    run: async ({ orders }) => {
      await orders.updateMany({ withdrawals: { $exists: false } }, { $set: { withdrawals: [] } })
      // A refund ends no statement, so a refunded order can keep an open one for good. With the status, only the orders that wait for an admin are in it.
      await orders.createIndex(
        { 'withdrawals.isOpen': 1 }, { partialFilterExpression: { 'withdrawals.isOpen': true, status: { $in: ['paid', 'shipped', 'delivered'] } } },
      )
    },
  },
  {
    name: '2026-12-26-order-mode-and-tries',
    // Only Stripe knows the mode of an order that is there already. The version before makes orders without both fields, which means the same.
    run: async ({ orders }) => {
      await orders.updateMany({ isLive: { $exists: false } }, { $set: { isLive: null } })
      await orders.updateMany({ failedChargeIds: { $exists: false } }, { $set: { failedChargeIds: [] } })
    },
  },
  {
    name: '2027-01-02-uploads',
    // Makes the collection too, which the version before does not know. No `EXPIRES`: the files have to go first, and only the job does that.
    run: async ({ uploads }) => {
      await uploads.createIndex({ createdAt: 1 })
    },
  },
]

/** Brings the database to the state that this version needs. When several servers start at once, one does it and the others wait. */
export async function migrate(database: Database, files: FileStore, log: Logger): Promise<void> {
  const work = async () => {
    const applied = new Set((await database.migrations.find().toArray()).map((migration) => migration._id))
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.name)) continue
      log.info({ migration: migration.name }, 'Migrating the database')
      await migration.run(database, files)
      await database.migrations.insertOne({ _id: migration.name, appliedAt: new Date() })
    }
  }
  for (let isWaiting = false; !(await withLease(database, 'migrations', work)); isWaiting = true) {
    // A warning, because the commands of `cli.ts` show nothing below it.
    if (!isWaiting) log.warn('Another server is migrating the database. If it was stopped in the middle, this one goes on after five minutes at the latest')
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}
