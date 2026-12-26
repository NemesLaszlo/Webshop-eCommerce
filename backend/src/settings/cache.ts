import { z } from 'zod'
import { lifetime, onceRight, optional } from './values.ts'

export interface CacheSettings {
  /** Null keeps the cache in the memory of this server. */
  redisUrl: string | null
  /** How long an answer of the catalog is kept, in milliseconds. With 0, every request reads from the database. */
  catalogLifetime: number
}

/** Checks all that the package would refuse, because it does that while the shop starts, and with an error that names no setting. */
function isRedisUrl(text = ''): boolean {
  try {
    const url = new URL(text)
    decodeURIComponent(url.username + url.password)
    return ['redis:', 'rediss:'].includes(url.protocol) && url.hostname !== '' && /^(\/\d*)?$/.test(url.pathname)
  } catch {
    return false
  }
}

/** What the server remembers for a short time, and where. */
export const cacheSettings = z.object({
  CACHE: optional(z.enum(['memory', 'redis'], 'Write memory or redis.').default('memory')),
  REDIS_URL: optional(z.string().optional()),
  CACHE_CATALOG_LIFETIME: optional(lifetime('0s', '1h').prefault('30s')),
}).refine(({ CACHE, REDIS_URL }) => CACHE === 'memory' || isRedisUrl(REDIS_URL), {
  path: ['REDIS_URL'],
  message: 'CACHE=redis needs the whole address, such as redis://localhost:6379, or rediss:// with TLS. In a password, write special characters encoded, such as %40 for @.',
  when: onceRight('CACHE', 'REDIS_URL'),
}).transform(({ CACHE, REDIS_URL = null, CACHE_CATALOG_LIFETIME }): CacheSettings => ({
  redisUrl: CACHE === 'redis' ? REDIS_URL : null, catalogLifetime: CACHE_CATALOG_LIFETIME,
}))
