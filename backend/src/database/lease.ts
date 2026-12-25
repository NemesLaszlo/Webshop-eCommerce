import type { Database } from './database.ts'
import { isDuplicateKey } from './database.ts'

/** A server that dies, or loses the database, keeps its lease this long. Then another one can start the same work, which must be safe. */
const LEASE_TIME = 5 * 60_000

/** Runs `work` unless another server holds the lease with this name. Returns whether it ran. */
export async function withLease(database: Database, name: string, work: () => Promise<void>, leaseTime = LEASE_TIME): Promise<boolean> {
  const owner = crypto.randomUUID()
  const until = () => new Date(Date.now() + leaseTime)
  try {
    await database.jobLeases.updateOne(
      { _id: name, until: { $lt: new Date() } }, { $set: { owner, until: until() } }, { upsert: true },
    )
  } catch (error) {
    // The lease is there and not over, so the upsert tried to insert it a second time.
    if (isDuplicateKey(error)) return false
    throw error
  }
  // Work that takes longer keeps the lease. When the database does not answer, the next round tries again.
  const renewal = setInterval(() => {
    database.jobLeases.updateOne({ _id: name, owner }, { $set: { until: until() } }).catch(() => {})
  }, leaseTime / 3)
  try {
    await work()
  } finally {
    clearInterval(renewal)
    await database.jobLeases.deleteOne({ _id: name, owner })
  }
  return true
}
