import { randomUUID } from 'node:crypto'
import { createClient } from '@redis/client'
import type { Logger } from '../../log.ts'
import type { Cache } from './cache.ts'

/** How long a command may take. The database answers faster than this. */
const TIMEOUT = 500
/** After a command that failed. So a Redis that hangs delays a few requests and not every one. */
const REST = 5_000
/** Also the longest time that a closed cache can keep the process from ending, together with the wait of the package before it tries again. */
const CONNECT_TIMEOUT = 2_000
/** In seconds. Only so that nothing stays in Redis for ever after the shop is gone or has another address. */
const VERSION_LIFETIME = 24 * 60 * 60

/**
 * In a Redis that several servers share. Every group has a version, which is a part of all its keys, and a clear writes a new one. A slow
 * load that began before it saves under the old version, where nobody reads any more. The version is random and not a counter: Redis
 * can lose it, and a counter that starts again would come to a number whose entries are still there.
 *
 * Redis is a help and never needed. While it is away, everything is loaded as if there was no cache.
 */
export class RedisCache implements Cache {
  private readonly client: ReturnType<typeof connect>
  private readonly prefix: string
  private readonly log: Logger
  /** What is being read or loaded now, so that many visitors at the same moment cause it once. */
  private readonly running = new Map<string, Promise<unknown>>()
  private isAway = false
  /** Once for each connection, because Redis can refuse every single command, for example when it is full. */
  private hasReportedFailure = false
  private restsUntil = 0
  /** Groups whose old entries are still in Redis, because it did not take the clear. */
  private readonly missedClears = new Set<string>()
  private readonly startTimer: NodeJS.Timeout

  /** Two shops with different prefixes never see each other's entries. */
  constructor(url: string, prefix: string, log: Logger) {
    this.prefix = prefix
    this.log = log
    this.client = connect(url)
    // It also happens at every try to connect again. Without a listener, it would end the process.
    this.client.on('error', (error: unknown) => this.reportAway(error))
    // One that takes the connection and never answers is no error for the package, and would stay unnoticed.
    this.startTimer = setTimeout(() => this.reportAway(new Error('it does not answer')), CONNECT_TIMEOUT).unref()
    this.client.on('ready', () => {
      clearTimeout(this.startTimer)
      if (this.isAway) log.info('Redis is back')
      this.isAway = false
      this.hasReportedFailure = false
      this.restsUntil = 0
      // Also when nobody visits this server: the others still read the old entries.
      for (const group of this.missedClears) void this.clear(group)
    })
    // Not awaited: it does not come back while Redis is away. It fails only when the cache is closed first.
    this.client.connect().catch(() => {})
  }

  async read<T>(group: string, key: string, lifetime: number, load: () => Promise<T>): Promise<T> {
    if (this.missedClears.has(group) && Date.now() >= this.restsUntil) await this.clear(group)
    const version = this.missedClears.has(group) ? null : await this.versionOf(group)
    if (version === null) return load()
    const name = `${this.prefix}${group}:${version}:${key}`
    const running = this.running.get(name) ?? this.readOrLoad(name, lifetime, load).finally(() => this.running.delete(name))
    this.running.set(name, running)
    return running as Promise<T>
  }

  async clear(group: string): Promise<void> {
    // Also while it rests: a clear that gets through is worth the wait.
    const done = await this.send(() => this.client.set(this.versionKey(group), randomUUID(), { expiration: { type: 'EX', value: VERSION_LIFETIME } }))
    if (done !== null) {
      this.missedClears.delete(group)
      return
    }
    if (!this.missedClears.has(group)) {
      this.log.warn({ group }, 'The cache could not be cleared. It is tried again. Until then, this server does not read from it, but others can show old data')
    }
    this.missedClears.add(group)
  }

  close(): void {
    clearTimeout(this.startTimer)
    this.client.destroy()
  }

  private async readOrLoad<T>(name: string, lifetime: number, load: () => Promise<T>): Promise<T> {
    const known = await this.ask(async () => {
      const text = await this.client.get(name)
      return text === null ? null : { value: JSON.parse(text) as T }
    })
    if (known) return known.value
    const value = await load()
    // Nobody has to wait for it. Redis keeps the order, so whoever asks next on this server finds it.
    void this.ask(() => this.client.set(name, JSON.stringify(value), { expiration: { type: 'PX', value: lifetime } }))
    return value
  }

  /** Null when Redis cannot say it. */
  private async versionOf(group: string): Promise<string | null> {
    const key = this.versionKey(group)
    const version = await this.ask(() => this.client.get(key))
    if (version !== null) return version
    // Another server can do the same right now, or clear the group. Only what is in Redis afterwards counts.
    await this.ask(() => this.client.set(key, randomUUID(), { condition: 'NX', expiration: { type: 'EX', value: VERSION_LIFETIME } }))
    return this.ask(() => this.client.get(key))
  }

  private reportAway(error: unknown): void {
    if (!this.isAway) this.log.warn({ err: error }, 'Redis is away. The shop goes on without its cache')
    this.isAway = true
  }

  private versionKey(group: string): string {
    return `${this.prefix}${group}:version`
  }

  private ask<T>(command: () => Promise<T>): Promise<T | null> {
    return Date.now() < this.restsUntil ? Promise.resolve(null) : this.send(command)
  }

  /** Null when it did not work. */
  private async send<T>(command: () => Promise<T>): Promise<T | null> {
    try {
      return await command()
    } catch (error) {
      // Without a connection it fails at once, and the listener above has reported that.
      if (!this.client.isReady) return null
      this.restsUntil = Date.now() + REST
      if (!this.hasReportedFailure) this.log.warn({ err: error }, 'Redis did not do what the cache asked for. More of these are not reported')
      this.hasReportedFailure = true
      return null
    }
  }
}

const connect = (url: string) => createClient({
  url,
  // Otherwise commands would wait for Redis to come back, and the visitors with them.
  disableOfflineQueue: true,
  socket: { connectTimeout: CONNECT_TIMEOUT },
  // Without `rejectInFlight`, a command that was sent already would wait for its answer without an end. The package calls it experimental, so
  // `package.json` takes only patch versions. After an update, the tests with a Redis that hangs say whether it still works.
  commandOptions: { timeout: TIMEOUT, rejectInFlight: true },
})
