import type { Config } from '../../config.ts'
import type { Logger } from '../../log.ts'
import { MemoryCache } from './memoryCache.ts'

/**
 * Remembers what was loaded, for a short time. It can forget everything at any moment, so nothing may exist only here. Only for what
 * everybody may see: no names, no orders, nothing that decides what somebody pays.
 */
export interface Cache {
  /**
   * What is known under this key, or else what `load` returns. That is plain data, as in JSON. Many who ask at the same moment
   * share one `load`. What it throws goes to them and is not remembered. A cache that does not work only means that `load` runs.
   */
  read<T>(group: string, key: string, lifetime: number, load: () => Promise<T>): Promise<T>
  /**
   * Forgets the whole group, also what is being loaded right now. Call it after the change is committed: what somebody loads before
   * that is still the old value. It never throws, because the change it follows has happened already.
   */
  clear(group: string): Promise<void>
  /** Without it, a connection would keep the process from ending. */
  close(): void
}

/** The cache of the settings. The package for Redis is only loaded when it is needed. Redis itself does not have to be there. */
export async function openCache({ cache, publicUrl }: Pick<Config, 'cache' | 'publicUrl'>, log: Logger): Promise<Cache> {
  if (cache.redis === null || cache.catalogLifetime === 0) return new MemoryCache(cache.maxSize)
  const { RedisCache } = await import('./redisCache.ts')
  // Shops can share one Redis. The address is what two of them never have in common.
  return new RedisCache(cache.redis.url, `${cache.redis.prefix ?? `webshop:${publicUrl.host}`}:`, log)
}
