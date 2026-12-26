import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { api, productDTO } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import { createClient } from 'redis'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { openCache, type Cache } from '../src/cache/cache.ts'
import { CatalogCache } from '../src/catalog/catalogCache.ts'
import { createLog } from '../src/log.ts'
import { RedisLine, startRedis } from './support/redis.ts'
import { TestShop } from './support/shop.ts'

const MINUTE = 60_000
const [WARN, INFO] = [40, 30]

let redis: Awaited<ReturnType<typeof startRedis>>
// A function, so that both types below are the same one. ESLint needs minutes to compare two clients.
const createInspector = (url: string) => createClient({ url })
/** Looks into Redis next to the shop. */
let inspector: ReturnType<typeof createInspector>
beforeAll(async () => {
  redis = await startRedis()
  inspector = createInspector(redis.url)
  await inspector.connect()
})
afterAll(async () => {
  inspector.destroy()
  await redis.stop()
})

const opened: { close: () => unknown }[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const thing of opened.splice(0).toReversed()) await thing.close()
})

let lines: { level: number; msg: string }[] = []
beforeEach(() => {
  lines = []
})
/** A cache as the server opens it. Its log is in `lines`. */
const open = async (redisUrl: string | null, host = `${crypto.randomUUID()}.example`): Promise<Cache> => {
  const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line) => void lines.push(JSON.parse(line) as (typeof lines)[number]) })
  const cache = await openCache({ cache: { redisUrl, catalogLifetime: MINUTE }, publicUrl: new URL(`https://${host}`) }, log)
  opened.push(cache)
  return cache
}
/** The same, as soon as Redis answers it. */
const openReady = async (redisUrl: string | null, host?: string): Promise<Cache> => {
  const cache = await open(redisUrl, host)
  await vi.waitUntil(() => isKept(cache), { timeout: 10_000 })
  return cache
}
/** Whether the cache remembers anything at the moment. */
const isKept = async (cache: Cache): Promise<boolean> => {
  const key = crypto.randomUUID()
  await cache.read('probe', key, MINUTE, async () => 'first')
  return (await cache.read('probe', key, MINUTE, async () => 'second')) === 'first'
}
const openLine = async (): Promise<RedisLine> => {
  const line = await RedisLine.open(redis.url)
  opened.push({ close: () => line.cut() })
  return line
}

/** What every cache has to do. */
const testCache = (openOne: () => Promise<Cache>) => () => {
  it('remembers what was loaded until its time is over', async () => {
    const cache = await openOne()
    const load = vi.fn(async () => ({ name: 'Őszi cipő', rating: null, tags: ['"', '\n'] }))
    const read = () => cache.read('group', 'key', 300, load)
    const loaded = await read()
    expect(loaded).toEqual({ name: 'Őszi cipő', rating: null, tags: ['"', '\n'] })
    expect(await read()).toEqual(loaded)
    expect(load).toHaveBeenCalledTimes(1)
    await sleep(400)
    expect(await read()).toEqual(loaded)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('loads once for many who ask at the same moment', async () => {
    const cache = await openOne()
    const load = vi.fn(() => sleep(50, 'value'))
    const answers = await Promise.all(Array.from({ length: 20 }, () => cache.read('group', 'key', MINUTE, load)))
    expect(new Set(answers)).toEqual(new Set(['value']))
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('passes an error on to all of them, and does not remember it', async () => {
    const cache = await openOne()
    const fail = vi.fn(() => sleep(50).then(() => { throw new Error('not found') }))
    const answers = await Promise.allSettled([1, 2].map(() => cache.read('group', 'key', MINUTE, fail)))
    expect(answers.map(({ status }) => status)).toEqual(['rejected', 'rejected'])
    expect(fail).toHaveBeenCalledTimes(1)
    expect(await cache.read('group', 'key', MINUTE, async () => 'value')).toBe('value')
  })

  it('forgets one group and keeps the others', async () => {
    const cache = await openOne()
    for (const group of ['one', 'two']) await cache.read(group, 'key', MINUTE, async () => 'old')
    await cache.clear('one')
    expect(await cache.read('one', 'key', MINUTE, async () => 'new')).toBe('new')
    expect(await cache.read('two', 'key', MINUTE, async () => 'new')).toBe('old')
  })

  it('never brings an old value back that was being loaded during a clear', async () => {
    const cache = await openOne()
    const { promise, resolve } = Promise.withResolvers<string>()
    const hasStarted = Promise.withResolvers<void>()
    const slow = cache.read('group', 'key', MINUTE, () => {
      hasStarted.resolve()
      return promise
    })
    await hasStarted.promise
    await cache.clear('group')
    // Whoever asks after the clear does not wait for the old one either.
    expect(await cache.read('group', 'key', MINUTE, async () => 'new')).toBe('new')
    resolve('old')
    expect(await slow).toBe('old')
    expect(await cache.read('group', 'key', MINUTE, async () => 'newer')).toBe('new')
  })
}

describe('the cache in memory', testCache(() => open(null)))
describe('the cache in Redis', testCache(() => openReady(redis.url)))

describe('the cache in memory', () => {
  it('holds a thousand entries, and gives up the one that was not used for the longest time', async () => {
    const cache = await open(null)
    const load = vi.fn(async () => 'value')
    const read = (key: number) => cache.read('group', String(key), MINUTE, load)
    for (let key = 0; key < 1_000; key++) await read(key)
    await read(0)
    await read(1_000)
    load.mockClear()
    await read(0)
    expect(load).not.toHaveBeenCalled()
    await read(1)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('does not load the package for Redis', async () => {
    const script = (redisUrl: string | null) => `
      import { createRequire } from 'node:module'
      const { openCache } = await import(${JSON.stringify(new URL('../src/cache/cache.ts', import.meta.url).href)})
      const cache = await openCache({ cache: { redisUrl: ${JSON.stringify(redisUrl)}, catalogLifetime: 1 }, publicUrl: new URL('https://a.example') }, { warn() {}, info() {} })
      console.log(Object.keys(createRequire(import.meta.url).cache).some((file) => /[\\\\/]@redis[\\\\/]/.test(file)))
      cache.close()`
    const run = async (redisUrl: string | null) => (await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script(redisUrl)])).stdout.trim()
    expect([await run(null), await run(redis.url)]).toEqual(['false', 'true'])
  })
})

describe('Redis', () => {
  it('is shared by the servers of a shop, with every clear', async () => {
    const [one, two] = [await openReady(redis.url, 'shop.example'), await openReady(redis.url, 'shop.example')]
    await one.read('group', 'key', MINUTE, async () => 'old')
    expect(await two.read('group', 'key', MINUTE, async () => 'new')).toBe('old')
    await two.clear('group')
    expect(await one.read('group', 'key', MINUTE, async () => 'new')).toBe('new')
  })

  it('never mixes two shops', async () => {
    const [one, two] = [await openReady(redis.url, 'one.example'), await openReady(redis.url, 'two.example')]
    await one.read('group', 'key', MINUTE, async () => 'one')
    expect(await two.read('group', 'key', MINUTE, async () => 'two')).toBe('two')
    await two.clear('group')
    expect(await one.read('group', 'key', MINUTE, async () => 'changed')).toBe('one')
  })

  it('brings nothing old back after it lost the version of a group', async () => {
    const cache = await openReady(redis.url, 'lost.example')
    await cache.read('group', 'key', MINUTE, async () => 'old')
    await cache.clear('group')
    // Twice, so that a counter would be at the number of the first entry again.
    for (const value of ['new', 'newer']) {
      expect(await inspector.del('webshop:lost.example:group:version')).toBe(1)
      expect(await cache.read('group', 'key', MINUTE, async () => value)).toBe(value)
    }
  })

  it('keeps nothing for ever', async () => {
    const cache = await openReady(redis.url, 'gone.example')
    await cache.read('group', 'key', MINUTE, async () => 'value')
    await cache.clear('group')
    const keys = await vi.waitUntil(async () => {
      const found = await inspector.keys('webshop:gone.example:group:*')
      return found.length === 2 && found
    })
    for (const key of keys) expect(await inspector.pTTL(key), key).toBeGreaterThan(0)
  })

  it('may be away at the start. The shop notices when it comes, and logs each once', async () => {
    const line = await openLine()
    await line.cut()
    const cache = await open(line.url)
    expect(await isKept(cache)).toBe(false)
    await cache.clear('group')
    // Long enough for several tries to connect.
    await sleep(1_500)
    expect(lines).toMatchObject([{ level: WARN, msg: expect.stringContaining('Redis is away') as string }])
    await line.restore()
    await vi.waitUntil(() => isKept(cache), { timeout: 10_000 })
    expect(lines).toMatchObject([{ level: WARN }, { level: INFO, msg: 'Redis is back' }])
  })

  it('may go away in the middle and come back', async () => {
    const line = await openLine()
    const cache = await openReady(line.url)
    await line.cut()
    const start = performance.now()
    for (let count = 0; count < 5; count++) {
      expect(await cache.read('group', 'key', MINUTE, async () => count)).toBe(count)
      await cache.clear('group')
    }
    // Nobody waits for it to come back, not even for the half second that a command may take.
    expect(performance.now() - start).toBeLessThan(400)
    await sleep(1_500)
    expect(lines).toMatchObject([{ level: WARN, msg: expect.stringContaining('Redis is away') as string }])
    await line.restore()
    await vi.waitUntil(() => isKept(cache), { timeout: 10_000 })
    expect(lines).toMatchObject([{ level: WARN }, { level: INFO }])
  })

  it('that hangs delays one request a little, and the next ones not at all', async () => {
    const line = await openLine()
    const cache = await openReady(line.url)
    line.freeze()
    const start = performance.now()
    expect(await cache.read('group', 'key', MINUTE, async () => 'value')).toBe('value')
    const first = performance.now() - start
    for (let count = 0; count < 100; count++) await cache.read('group', 'key', MINUTE, async () => 'value')
    expect(first).toBeLessThan(1_500)
    expect(performance.now() - start - first).toBeLessThan(400)
    expect(lines).toMatchObject([{ level: WARN, msg: expect.stringContaining('did not do what the cache asked for') as string }])
  })

  it('that refuses to save is reported once', async () => {
    const cache = await openReady(redis.url)
    const settings = async (memory: string) => inspector.configSet({ maxmemory: memory, 'maxmemory-policy': 'noeviction' })
    await settings('1')
    try {
      const now = vi.spyOn(Date, 'now')
      for (let count = 0; count < 5; count++) {
        // As if the pause after a failure was over.
        now.mockReturnValue(performance.timeOrigin + performance.now() + count * MINUTE)
        expect(await cache.read('group', 'key', MINUTE, async () => count)).toBe(count)
        await sleep(20)
      }
    } finally {
      await settings('0')
    }
    expect(lines).toHaveLength(1)
  })

  it.each(['is there', 'is away', 'hangs'])('lets a command of the shop end when it %s', { timeout: 40_000 }, async (state) => {
    await using shop = await TestShop.open()
    const line = await openLine()
    if (state === 'is away') await line.cut()
    if (state === 'hangs') line.freeze()
    const start = performance.now()
    // Without its own end, this fails after the time limit.
    const { stdout } = await promisify(execFile)(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), 'migrate'], {
      timeout: 15_000,
      env: {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: 'production', PUBLIC_URL: 'https://shop.example', MONGODB_URI: shop.config.mongoUri,
        STORAGE_FOLDER: shop.folder, STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_PUBLISHABLE_KEY: 'pk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec_1', CACHE: 'redis', REDIS_URL: line.url,
      },
    })
    expect(performance.now() - start).toBeLessThan(15_000)
    expect(stdout.split('\n').filter((text) => text.includes('Redis is away'))).toHaveLength(state === 'is away' ? 1 : 0)
  })
})

describe('the answers of the catalog', () => {
  it('are not kept with a lifetime of 0, and then nothing connects to Redis', async () => {
    const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line) => void lines.push(JSON.parse(line) as (typeof lines)[number]) })
    const cache = await openCache({ cache: { redisUrl: 'redis://127.0.0.1:1', catalogLifetime: 0 }, publicUrl: new URL('https://a.example') }, log)
    opened.push(cache)
    const answers = new CatalogCache(cache, 0)
    expect([await answers.read(['x'], async () => 'first'), await answers.read(['x'], async () => 'second')]).toEqual(['first', 'second'])
    await sleep(300)
    expect(lines).toEqual([])
  })

  it('of another version of the shop are not read, but a clear reaches both', async () => {
    const cache = await open(null)
    vi.resetModules()
    vi.doMock('@webshop/shared', () => ({
      api: { catalog: { ...api.catalog, product: { ...api.catalog.product, response: productDTO.extend({ weight: z.number() }) } } },
    }))
    const { CatalogCache: After } = await import('../src/catalog/catalogCache.ts')
    vi.doUnmock('@webshop/shared')
    const [before, after] = [new CatalogCache(cache, MINUTE), new After(cache, MINUTE)]
    await before.read(['product', 'bag'], async () => 'old format')
    expect(await after.read(['product', 'bag'], async () => 'new format')).toBe('new format')
    await after.clear()
    expect(await before.read(['product', 'bag'], async () => 'changed')).toBe('changed')
  })
})

describe.each(['memory', 'redis'])('a shop with CACHE=%s', (kind) => {
  let shop: TestShop
  beforeAll(async () => {
    // An address of its own, so that it has a part of Redis for itself.
    shop = await TestShop.open({ CACHE: kind, REDIS_URL: redis.url, CACHE_CATALOG_LIFETIME: '1h', PUBLIC_URL: `http://${crypto.randomUUID()}.example` })
    await vi.waitUntil(() => isKept(shop.cache), { timeout: 10_000 })
  })
  afterAll(() => shop[Symbol.asyncDispose]())
  beforeEach(() => shop.cache.clear('catalog'))

  const visit = async (slug: string) => (await shop.visitor().call(api.catalog.product, { params: { slug } })).data
  const list = async (query = {}) => (await shop.visitor().call(api.catalog.products, { query })).data.items
  const categories = async () => (await shop.visitor().call(api.catalog.categories, {})).data
  /** Behind the back of the shop, so nothing clears the cache. */
  const change = (id: string, fields: object) => shop.database.products.updateOne({ _id: new ObjectId(id) }, { $set: fields })

  it('reads a product, a page and the categories once', async () => {
    const product = await shop.product({ name: 'Before', category: `Kept ${kind}` })
    const query = { category: product.category }
    const answers = [await visit(product.slug), await list(query), await categories()]
    await change(product.id, { name: 'After', category: 'Other' })
    expect([await visit(product.slug), await list(query), await categories()]).toEqual(answers)
    // Another question is another entry.
    expect(await list({ ...query, inStock: true })).toEqual([])
  })

  it('shows every change by an admin at the next visit', async () => {
    const admin = await shop.admin()
    const category = `Changed ${kind}`
    const look = async () => [(await list({ category })).map(({ name, price }) => [name, price]), (await categories()).find(({ name }) => name === category)?.productCount]
    expect(await look()).toEqual([[], undefined])
    const values = { name: 'Lamp', slug: `lamp-${kind}`, brand: 'Brand', category, description: '', price: 1_000, imageIds: [], isActive: true }
    const { data: { id, version } } = await admin.call(api.admin.createProduct, { body: { ...values, stock: 3 } })
    expect(await look()).toEqual([[['Lamp', 1_000]], 1])
    expect(await visit(values.slug)).toMatchObject({ price: 1_000, stock: 3 })

    await admin.call(api.admin.adjustStock, { params: { id }, body: { adjustmentId: crypto.randomUUID(), change: 4 } })
    expect(await visit(values.slug)).toMatchObject({ stock: 7 })
    await admin.call(api.admin.updateProduct, { params: { id }, body: { ...values, price: 2_000, version } })
    expect(await visit(values.slug)).toMatchObject({ price: 2_000 })
    expect(await look()).toEqual([[['Lamp', 2_000]], 1])
    await admin.call(api.admin.updateProduct, { params: { id }, body: { ...values, isActive: false, version: version + 1 } })
    expect((await shop.visitor().call(api.catalog.product, { params: { slug: values.slug } })).status).toBe(404)
    expect(await look()).toEqual([[], undefined])
  })

  it('shows a new rating at the next visit, and clears only after it is committed', async () => {
    const [customer, admin] = [await shop.customer(), await shop.admin()]
    const product = await shop.product()
    const { intentId } = await shop.placeOrder(customer, [{ productId: product.id, quantity: 1 }])
    await shop.pay(intentId)
    const committed: (number | undefined)[] = []
    const clear = shop.cache.clear.bind(shop.cache)
    vi.spyOn(shop.cache, 'clear').mockImplementation(async (group) => {
      // Without the session of a transaction, so it sees only what is committed.
      committed.push((await shop.database.products.findOne({ _id: new ObjectId(product.id) }))?.reviewCount)
      return clear(group)
    })
    expect(await visit(product.slug)).toMatchObject({ rating: null })
    await customer.call(api.catalog.saveReview, { params: { id: product.id }, body: { rating: 4, comment: '' } })
    expect(await visit(product.slug)).toMatchObject({ rating: 4, reviewCount: 1 })
    const review = await shop.database.reviews.findOne({ productId: new ObjectId(product.id) })
    await admin.call(api.admin.deleteReview, { params: { id: String(review?._id) } })
    expect(await visit(product.slug)).toMatchObject({ rating: null, reviewCount: 0 })
    expect(committed).toEqual([1, 0])
  })

  it('never charges an old price, and never sells what is only in stock in the cache', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ price: 1_000, stock: 5 })
    const items = [{ productId: product.id, quantity: 2 }]
    const { data: shown } = await customer.call(api.orders.quote, { body: { items } })
    await visit(product.slug)
    await change(product.id, { price: 3_000 })
    expect((await visit(product.slug)).price).toBe(1_000)

    const { data: quote } = await customer.call(api.orders.quote, { body: { items } })
    expect(quote.totals.total).toBeGreaterThan(shown.totals.total)
    const body = { checkoutId: crypto.randomUUID(), items, shippingAddress: { name: 'Anna Kiss', line1: 'Fő utca 1.', line2: '', postalCode: '1011', city: 'Budapest', state: '', country: 'HU' } }
    expect((await customer.call(api.orders.create, { body: { ...body, expectedTotal: shown.totals.total } })).error?.code).toBe('order.total_changed')

    await change(product.id, { stock: 1 })
    expect((await visit(product.slug)).stock).toBe(5)
    expect((await customer.call(api.orders.create, { body: { ...body, expectedTotal: quote.totals.total } })).error?.code).toBe('product.insufficient_stock')
  })

  it('is not touched by an order', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ stock: 5 })
    await visit(product.slug)
    const spies = [vi.spyOn(shop.cache, 'read'), vi.spyOn(shop.cache, 'clear')]
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: product.id, quantity: 2 }])
    await shop.pay(intentId)
    expect((await customer.call(api.orders.get, { params: { id: order.id } })).data.paidAt).not.toBeNull()
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    expect((await visit(product.slug)).stock).toBe(5)
    expect(await shop.stockOf(product.id)).toBe(3)
  })

  it('caches nothing that is about a person', async () => {
    const [customer, admin] = [await shop.customer('Zsófia Secret'), await shop.admin()]
    const product = await shop.product()
    const { intentId } = await shop.placeOrder(customer, [{ productId: product.id, quantity: 1 }])
    await shop.pay(intentId)
    const params = { id: product.id }
    await customer.call(api.catalog.saveReview, { params, body: { rating: 5, comment: 'Secret comment' } })
    const read = vi.spyOn(shop.cache, 'read')
    await customer.call(api.catalog.products, { query: { search: 'secret@example.com' } })
    expect((await customer.call(api.catalog.reviews, { params, query: {} })).data.items[0]?.author).toBe('Zsófia Secret')
    await customer.call(api.catalog.ownReview, { params })
    await customer.call(api.account.session, {})
    await customer.call(api.orders.list, { query: {} })
    await admin.call(api.admin.products, { query: {} })
    await admin.call(api.admin.product, { params })
    await admin.call(api.admin.reviews, { params, query: {} })
    expect(read).not.toHaveBeenCalled()
  })
})

it('a shop goes on without its Redis, and says that it is ready', async () => {
  await using shop = await TestShop.open({ CACHE: 'redis', REDIS_URL: 'redis://127.0.0.1:1', CACHE_CATALOG_LIFETIME: '1h' })
  const admin = await shop.admin()
  const { slug, id, version, ...values } = await shop.product()
  const visit = async () => (await shop.visitor().call(api.catalog.product, { params: { slug } })).data.price
  expect(await visit()).toBe(2_500)
  const { name, brand, category, description, imageIds, isActive } = values
  const { status } = await admin.call(api.admin.updateProduct, { params: { id }, body: { name, slug, brand, category, description, imageIds, isActive, price: 9_900, version } })
  expect([status, await visit()]).toEqual([200, 9_900])
  expect((await shop.visitor().fetch('/health/ready')).status).toBe(200)
})
