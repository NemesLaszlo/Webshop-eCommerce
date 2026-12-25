import { createHash } from 'node:crypto'
import type { Database } from '../database/database.ts'
import { Errors } from '../errors.ts'

interface Rule {
  /** How often, in one window. */
  limit: number
  minutes: number
}

const RULES = {
  /** One address and one account: slows down guessing a password. */
  login: { limit: 10, minutes: 15 },
  /** One address and all accounts: slows down trying leaked passwords. */
  loginAddress: { limit: 100, minutes: 15 },
  password: { limit: 10, minutes: 15 },
  register: { limit: 20, minutes: 60 },
  passwordReset: { limit: 5, minutes: 60 },
  /** One address and all accounts: nobody can fill the mailboxes of all customers. */
  passwordResetAddress: { limit: 20, minutes: 60 },
  resetToken: { limit: 20, minutes: 60 },
  order: { limit: 30, minutes: 60 },
} satisfies Record<string, Rule>

/** Counts in the database, so the limits hold for all servers together. */
export class RateLimiter {
  private readonly database: Database

  constructor(database: Database) {
    this.database = database
  }

  /** Counts one try and throws when there were too many. */
  async check(rule: keyof typeof RULES, ...subject: string[]): Promise<void> {
    const { limit, minutes } = RULES[rule]
    const length = minutes * 60_000
    const window = Math.floor(Date.now() / length)
    // A hash, so that no addresses are stored.
    const id = createHash('sha256').update(JSON.stringify([rule, window, ...subject])).digest('base64url')
    const entry = await this.database.limits.findOneAndUpdate(
      { _id: id },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 1) * length) } },
      { upsert: true, returnDocument: 'after' },
    )
    if (entry && entry.count > limit) throw Errors.tooManyRequests()
  }
}
