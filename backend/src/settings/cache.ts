import { z } from 'zod'
import { lifetime, onceRight, optional, size } from './values.ts'

export interface CacheSettings {
  /** What the cache may take in the memory of this server, in bytes. */
  maxSize: number
  /** Null keeps the cache in the memory of this server. The address has the password in it. Without a prefix, the address of the shop keeps its keys apart. */
  redis: { url: string; prefix: string | null } | null
  /** How long an answer of the catalog is kept, in milliseconds. With 0, there is no cache, and every request reads from the database. */
  catalogLifetime: number
}

/** Checks all that the package would refuse, because it does that while the shop starts, and with an error that names no setting. */
function parseRedisUrl(text = ''): URL | null {
  try {
    const url = new URL(text)
    decodeURIComponent(url.username + url.password)
    return ['redis:', 'rediss:'].includes(url.protocol) && url.hostname !== '' && /^(\/\d*)?$/.test(url.pathname) ? url : null
  } catch {
    return null
  }
}

/** The package would drop a password that it gets next to an address with a user, and say nothing. So it goes into the address. */
function withPassword(text: string, password: string | undefined): string {
  const url = parseRedisUrl(text)
  if (!url || password === undefined) return text
  url.password = encodeURIComponent(password)
  return url.href
}

const PREFIX_RULE = 'Write up to 64 letters without accents, digits, dots, - or _, and between them also colons, such as my-shop.'

/** What the server remembers for a short time, and where. */
export const cacheSettings = z.object({
  CACHE: optional(z.enum(['memory', 'redis', 'none'], 'Write memory, redis or none.').default('memory')),
  CACHE_MAX_SIZE: optional(size('1mb', '1gb').prefault('64mb')),
  REDIS_URL: optional(z.string().optional()),
  REDIS_PASSWORD: optional(z.string().optional()),
  /** Without the characters that mean something in a pattern of Redis. The shop adds the colon at the end. */
  REDIS_PREFIX: optional(
    z.string().max(64, PREFIX_RULE).regex(/^[\w.-]+(:[\w.-]+)*$/, PREFIX_RULE).optional(),
  ),
  CACHE_CATALOG_LIFETIME: optional(lifetime('0s', '1h').prefault('30s')),
}).refine(({ CACHE, REDIS_URL }) => CACHE !== 'redis' || parseRedisUrl(REDIS_URL) !== null, {
  path: ['REDIS_URL'],
  message: 'CACHE=redis needs the whole address, such as redis://localhost:6379, or rediss:// with TLS. A password goes into REDIS_PASSWORD.',
  when: onceRight('CACHE', 'REDIS_URL'),
}).refine(({ CACHE, REDIS_URL, REDIS_PASSWORD }) => CACHE !== 'redis' || REDIS_PASSWORD === undefined || !parseRedisUrl(REDIS_URL)?.password, {
  path: ['REDIS_PASSWORD'], message: 'REDIS_URL has a password too. Write it in only one of the two.', when: onceRight('CACHE', 'REDIS_URL', 'REDIS_PASSWORD'),
}).transform(({ CACHE, CACHE_MAX_SIZE, REDIS_URL = '', REDIS_PASSWORD, REDIS_PREFIX = null, CACHE_CATALOG_LIFETIME }): CacheSettings => ({
  maxSize: CACHE_MAX_SIZE,
  redis: CACHE === 'redis' ? { url: withPassword(REDIS_URL, REDIS_PASSWORD), prefix: REDIS_PREFIX } : null,
  catalogLifetime: CACHE === 'none' ? 0 : CACHE_CATALOG_LIFETIME,
}))
