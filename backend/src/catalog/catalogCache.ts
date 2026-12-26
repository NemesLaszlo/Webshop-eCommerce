import { createHash } from 'node:crypto'
import { api } from '@webshop/shared'
import { z } from 'zod'
import type { Cache } from '../cache/cache.ts'

const GROUP = 'catalog'
/**
 * What the cached answers look like. During an update, two versions of the shop can share a Redis. The new one must not read an answer that
 * lacks a new field. Both clear the same group, so a change through one is visible in the other.
 */
const FORMAT = createHash('sha256')
  .update(JSON.stringify([api.catalog.products, api.catalog.product, api.catalog.categories].map(({ response }) => response && z.toJSONSchema(response))))
  .digest('hex').slice(0, 12)

/**
 * Answers of the catalog, which are the same for every visitor. Whatever changes a product clears them after it is saved. Only orders do
 * not: the stock they take can be old for as long as the lifetime. The checkout never reads from here.
 */
export class CatalogCache {
  private readonly cache: Cache
  private readonly lifetime: number

  constructor(cache: Cache, lifetime: number) {
    this.cache = cache
    this.lifetime = lifetime
  }

  read<T>(question: unknown[], load: () => Promise<T>): Promise<T> {
    return this.lifetime === 0 ? load() : this.cache.read(GROUP, `${FORMAT}:${JSON.stringify(question)}`, this.lifetime, load)
  }

  clear(): Promise<void> {
    return this.cache.clear(GROUP)
  }
}
