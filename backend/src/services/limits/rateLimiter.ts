import { createHash } from 'node:crypto'
import { isIPv6 } from 'node:net'
import type { Database } from '../../database/database.ts'
import { Errors } from '../../errors.ts'
import type { LimitSettings } from '../../settings/limits.ts'

/** Counts in the database, so the limits hold for all servers together. */
export class RateLimiter {
  private readonly database: Database
  private readonly rules: LimitSettings

  constructor(database: Database, rules: LimitSettings) {
    this.database = database
    this.rules = rules
  }

  /** Counts one try and throws when there were too many. */
  async check(rule: keyof LimitSettings, ...subject: string[]): Promise<void> {
    if (!(await this.allows(rule, ...subject))) throw Errors.tooManyRequests()
  }

  /** Counts one try and tells whether it is within the limit, for callers that must not show it. */
  async allows(rule: keyof LimitSettings, ...subject: string[]): Promise<boolean> {
    const { id, expiresAt } = this.currentWindow(rule, subject)
    const entry = await this.database.limits.findOneAndUpdate(
      { _id: id }, { $inc: { count: 1 }, $setOnInsert: { expiresAt } }, { upsert: true, returnDocument: 'after' },
    )
    return !entry || entry.count <= this.rules[rule].limit
  }

  /** Starts counting from zero again. */
  async clear(rule: keyof LimitSettings, ...subject: string[]): Promise<void> {
    await this.database.limits.deleteOne({ _id: this.currentWindow(rule, subject).id })
  }

  private currentWindow(rule: keyof LimitSettings, subject: string[]): { id: string; expiresAt: Date } {
    const length = this.rules[rule].window
    const window = Math.floor(Date.now() / length)
    // A hash, so that no addresses are stored.
    const id = createHash('sha256').update(JSON.stringify([rule, window, ...subject])).digest('base64url')
    return { id, expiresAt: new Date((window + 1) * length) }
  }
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
