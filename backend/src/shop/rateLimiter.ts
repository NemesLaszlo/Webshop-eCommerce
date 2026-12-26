import { createHash } from 'node:crypto'
import { isIPv6 } from 'node:net'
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
  /** One account and all addresses: slows down guessing with many computers. The owner gets back in with a new password. */
  loginAccount: { limit: 100, minutes: 60 },
  password: { limit: 10, minutes: 15 },
  /** One address and all mailboxes: links for new customers and for changed addresses together. */
  emailLink: { limit: 20, minutes: 60 },
  /** One mailbox and all addresses: nobody can flood it from many networks, whether it has an account or not. */
  emailLinkMailbox: { limit: 3, minutes: 60 },
  emailToken: { limit: 20, minutes: 60 },
  passwordReset: { limit: 5, minutes: 60 },
  /** One address and all accounts: nobody can fill the mailboxes of all customers. */
  passwordResetAddress: { limit: 20, minutes: 60 },
  /** One account and all addresses: nobody can flood the mailbox of a customer from many networks. */
  passwordResetAccount: { limit: 3, minutes: 60 },
  resetToken: { limit: 20, minutes: 60 },
  order: { limit: 30, minutes: 60 },
  /** Each of them can ask Stripe, which has a limit of its own for the whole shop. */
  payment: { limit: 60, minutes: 1 },
} satisfies Record<string, Rule>

/** Counts in the database, so the limits hold for all servers together. */
export class RateLimiter {
  private readonly database: Database

  constructor(database: Database) {
    this.database = database
  }

  /** Counts one try and throws when there were too many. */
  async check(rule: keyof typeof RULES, ...subject: string[]): Promise<void> {
    if (!(await this.allows(rule, ...subject))) throw Errors.tooManyRequests()
  }

  /** Counts one try and tells whether it is within the limit, for callers that must not show it. */
  async allows(rule: keyof typeof RULES, ...subject: string[]): Promise<boolean> {
    const { id, expiresAt } = currentWindow(rule, subject)
    const entry = await this.database.limits.findOneAndUpdate(
      { _id: id }, { $inc: { count: 1 }, $setOnInsert: { expiresAt } }, { upsert: true, returnDocument: 'after' },
    )
    return !entry || entry.count <= RULES[rule].limit
  }

  /** Starts counting from zero again. */
  async clear(rule: keyof typeof RULES, ...subject: string[]): Promise<void> {
    await this.database.limits.deleteOne({ _id: currentWindow(rule, subject).id })
  }
}

function currentWindow(rule: keyof typeof RULES, subject: string[]): { id: string; expiresAt: Date } {
  const length = RULES[rule].minutes * 60_000
  const window = Math.floor(Date.now() / length)
  // A hash, so that no addresses are stored.
  const id = createHash('sha256').update(JSON.stringify([rule, window, ...subject])).digest('base64url')
  return { id, expiresAt: new Date((window + 1) * length) }
}

/**
 * Who is behind an address, as far as a limit can tell. An IPv6 connection comes with 2^64 addresses, so only the network in front of
 * them counts. An IPv4 address that is written as an IPv6 one stays what it is.
 */
export function toNetwork(ip: string): string {
  if (!isIPv6(ip)) return ip
  // A URL writes every address in one form: small letters, no zeros in front, and `::` for the longest row of zeros.
  const address = new URL(`http://[${ip.replace(/%.*/, '')}]`).hostname.slice(1, -1)
  const [, high, low] = /^::ffff:(\w+):(\w+)$/.exec(address) ?? []
  if (high && low) return [high, low].map((part) => parseInt(part, 16)).flatMap((part) => [part >> 8, part & 255]).join('.')

  const [front = [], back = []] = address.split('::').map((part) => part.split(':').filter(Boolean))
  const zeros = Array<string>(8 - front.length - back.length).fill('0')
  return `${[...front, ...zeros, ...back].slice(0, 4).join(':')}::/64`
}
