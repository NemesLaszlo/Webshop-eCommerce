import type { Database } from './database.ts'
import { isDuplicateKey } from './database.ts'

/** A server that dies keeps its lease this long. Work under a lease must be safe if it takes longer and a second server starts it. */
const LEASE_TIME = 5 * 60_000

/** Runs `work` unless another server holds the lease with this name. Returns whether it ran. */
export async function withLease(database: Database, name: string, work: () => Promise<void>): Promise<boolean> {
  const owner = crypto.randomUUID()
  const now = new Date()
  try {
    await database.jobLeases.updateOne(
      { _id: name, until: { $lt: now } }, { $set: { owner, until: new Date(now.getTime() + LEASE_TIME) } }, { upsert: true },
    )
  } catch (error) {
    // The lease is there and not over, so the upsert tried to insert it a second time.
    if (isDuplicateKey(error)) return false
    throw error
  }
  try {
    await work()
  } finally {
    await database.jobLeases.deleteOne({ _id: name, owner })
  }
  return true
}
