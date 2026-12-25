import { ObjectId } from 'mongodb'
import type { Logger } from 'pino'
import type { Database } from './database.ts'
import { withLease } from './lease.ts'

interface Migration {
  /** Never changes once it is published: the name records that the migration ran. */
  name: string
  /** Must be safe to run again, in case the server stopped in the middle. */
  run: (database: Database) => Promise<void>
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
]

/** Brings the database to the state that this version needs. When several servers start at once, one does it and the others wait. */
export async function migrate(database: Database, log: Logger): Promise<void> {
  const work = async () => {
    const applied = new Set((await database.migrations.find().toArray()).map((migration) => migration._id))
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.name)) continue
      log.info({ migration: migration.name }, 'Migrating the database')
      await migration.run(database)
      await database.migrations.insertOne({ _id: migration.name, appliedAt: new Date() })
    }
  }
  while (!(await withLease(database, 'migrations', work))) await new Promise((resolve) => setTimeout(resolve, 500))
}
