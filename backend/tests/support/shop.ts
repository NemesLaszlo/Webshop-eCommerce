import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { api, type AddressDTO, type CreateProductDTO, type Endpoint, type ErrorDTO, type RequestOf, type ResponseOf } from '@webshop/shared'
import { inject, vi } from 'vitest'
import { createApp } from '../../src/app.ts'
import { readConfig, type Config } from '../../src/config.ts'
import { Database } from '../../src/database/database.ts'
import { migrate } from '../../src/database/migrations.ts'
import { createLog } from '../../src/log.ts'
import { openCache, type Cache } from '../../src/services/cache/cache.ts'
import { openFileStore, type FileStore } from '../../src/services/storage/fileStore.ts'
import { createServices, type Services } from '../../src/services.ts'
import { StripeStandIn, WEBHOOK_SECRET } from './stripeStandIn.ts'

export const ADDRESS: AddressDTO = { name: 'Anna Kiss', line1: 'Fő utca 1.', line2: '', postalCode: '1011', city: 'Budapest', state: '', country: 'HU' }
export const PASSWORD = 'a long enough password'

export type Answer<T> = { status: number; data: T; error: ErrorDTO | null }

/** Calls the API like a browser does: it keeps the cookie and sends its origin. */
export class TestClient {
  cookie = ''
  private readonly shop: TestShop

  constructor(shop: TestShop) {
    this.shop = shop
  }

  async call<E extends Endpoint>(endpoint: E, request: RequestOf<E>, headers: Record<string, string> = {}): Promise<Answer<ResponseOf<E>>> {
    const { params = {}, query = {}, body } = request as { params?: object; query?: object; body?: object }
    const path = endpoint.path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(String((params as Record<string, unknown>)[name])))
    const search = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined).map(([name, value]) => [name, String(value)]))
    const response = await this.fetch(`${path}?${search.toString()}`, {
      method: endpoint.method.toUpperCase(),
      headers: { 'content-type': 'application/json', ...headers },
      ...(body && endpoint.method !== 'get' && { body: JSON.stringify(body) }),
    })
    const text = await response.text()
    const json: unknown = text ? JSON.parse(text) : undefined
    return { status: response.status, data: json as ResponseOf<E>, error: response.ok ? null : (json as ErrorDTO) }
  }

  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(new URL(path, this.shop.url), {
      ...init, headers: { origin: this.shop.config.publicUrl.origin, ...(this.cookie && { cookie: this.cookie }), ...(init.headers as Record<string, string>) },
    })
    const cookie = response.headers.getSetCookie().find((line) => /^(__Host-)?session=/.test(line))
    if (cookie) this.cookie = cookie.split(';')[0] ?? ''
    return response
  }
}

/** A whole shop with its own database, its own folder for files and its own stand-in for Stripe, on a free port. */
export class TestShop {
  readonly database: Database
  readonly files: FileStore
  /** Where `files` keeps them. */
  readonly folder: string
  readonly cache: Cache
  readonly config: Config
  readonly services: Services
  readonly stripe: StripeStandIn
  readonly url: string
  private readonly close: () => Promise<void>
  private people = 0

  private constructor(parts: {
    database: Database; files: FileStore; folder: string; cache: Cache; config: Config; services: Services; stripe: StripeStandIn; url: string
    close: () => Promise<void>
  }) {
    this.database = parts.database
    this.files = parts.files
    this.folder = parts.folder
    this.cache = parts.cache
    this.config = parts.config
    this.services = parts.services
    this.stripe = parts.stripe
    this.url = parts.url
    this.close = parts.close
  }

  static async open(env: Record<string, string> = {}): Promise<TestShop> {
    const stripe = new StripeStandIn()
    const mongoUri = new URL(inject('mongoUri'))
    mongoUri.pathname = `/test-${crypto.randomUUID()}`
    // For tests that look at what the shop asks the database.
    mongoUri.searchParams.set('monitorCommands', 'true')
    const folder = await mkdtemp(join(tmpdir(), 'webshop-files-'))
    const config = readConfig({
      NODE_ENV: 'test', LOG_LEVEL: 'silent', MONGODB_URI: mongoUri.href, STRIPE_API_URL: await stripe.start(),
      // Nothing listens there, also when a mailbox runs on this computer.
      SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', STORAGE_FOLDER: folder,
      // Tests change products in the database directly, and look at the catalog right after it. Those of the cache turn it on.
      CACHE_CATALOG_LIFETIME: '0s',
      STRIPE_SECRET_KEY: 'sk_test_stand_in', STRIPE_PUBLISHABLE_KEY: 'pk_test_stand_in', STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET, ...env,
    })
    const log = createLog(config)
    const files = await openFileStore(config.storage)
    const database = await Database.connect(config.mongoUri, log)
    await migrate(database, files, log)
    const cache = await openCache(config, log)
    const services = createServices({ database, files, cache, config, log })
    const server = createServer(createApp({ database, config, services, log }))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return new TestShop({
      database, files, folder, cache, config, services, stripe,
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      close: async () => {
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
        await stripe.stop()
        cache.close()
        await database.db.dropDatabase()
        await database.close()
        await rm(folder, { recursive: true })
      },
    })
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close()
  }

  /** The files of the shop, but with something else in place of some steps, for example a failure. */
  filesWith(changes: Partial<FileStore>): FileStore {
    const { files } = this
    return { save: (name, content) => files.save(name, content), read: (name) => files.read(name), delete: (name) => files.delete(name), ...changes }
  }

  visitor(): TestClient {
    return new TestClient(this)
  }

  /** The token of the link in the newest email to somebody. */
  async tokenTo(email: string): Promise<string> {
    const mail = await this.database.mails.findOne({ to: email, text: /#/ }, { sort: { _id: -1 } })
    const token = /#(\S+)/.exec(mail?.text ?? '')?.[1]
    if (!token) throw new Error(`There is no link for ${email}`)
    return token
  }

  /** A new account that is signed in, made with the link from the email like any other. */
  async customer(name = 'Anna Kiss'): Promise<TestClient & { email: string; id: string }> {
    // All of them come from one address, which the limits would stop.
    await this.database.limits.deleteMany({})
    const client = this.visitor()
    const email = `person${++this.people}@example.com`
    await client.call(api.account.register, { body: { email } })
    const { data } = await client.call(api.account.confirmRegistration, { body: { token: await this.tokenTo(email), name, password: PASSWORD } })
    // So that a test finds only the emails that it is about.
    await this.database.mails.deleteMany({ to: email })
    return Object.assign(client, { email, id: data.id })
  }

  async admin(name = 'Admin'): Promise<TestClient & { email: string; id: string }> {
    const client = await this.customer(name)
    await this.database.users.updateOne({ email: client.email }, { $set: { role: 'admin' } })
    return client
  }

  async product(values: Partial<CreateProductDTO> = {}) {
    const name = values.name ?? `Product ${crypto.randomUUID().slice(0, 8)}`
    return this.services.products.create({
      name, slug: name.toLowerCase().replaceAll(' ', '-'), brand: 'Brand', category: 'Things', description: '', price: 2_500, imageIds: [], isActive: true,
      stock: 10, ...values,
    })
  }

  async stockOf(productId: string): Promise<number> {
    return (await this.services.products.get(new (await import('mongodb')).ObjectId(productId))).stock
  }

  /** An order that waits for its payment, and the id of the payment. */
  async placeOrder(client: TestClient, items: { productId: string; quantity: number }[]) {
    const { data: quote } = await client.call(api.orders.quote, { body: { items } })
    const { data: order, error } = await client.call(api.orders.create, {
      body: { checkoutId: crypto.randomUUID(), items, shippingAddress: ADDRESS, expectedTotal: quote.totals.total },
    })
    if (error) throw Object.assign(new Error(error.message), { code: error.code })
    const { data: payment } = await client.call(api.orders.startPayment, { params: { id: order.id } })
    return { order, intentId: payment.clientSecret.split('_secret_')[0] ?? '' }
  }

  /** The customer pays, and Stripe reports it. */
  async pay(intentId: string): Promise<void> {
    await this.stripe.sendEvent(this.url, 'payment_intent.succeeded', this.stripe.setIntent(intentId, 'succeeded'))
  }

  /** Does something at the last moment before the next transaction. */
  beforeTransaction(work: () => Promise<unknown>): void {
    const { database } = this
    const transaction = database.transaction.bind(database)
    vi.spyOn(database, 'transaction').mockImplementationOnce(async (run) => {
      await work()
      return transaction(run)
    })
  }

  /**
   * Call it inside a transaction, to let another one meet it. Starts `work` and comes back when it is done, or when MongoDB makes a
   * transaction of it start again, because the open one has changed the same document. Then `work` can only finish after the open one, so
   * await `done` outside of it.
   */
  async startMeanwhile(work: () => Promise<unknown>): Promise<{ done: Promise<unknown> }> {
    const { database } = this
    const transaction = database.transaction.bind(database)
    const { promise: hasToWait, resolve: startsAgain } = Promise.withResolvers<void>()
    const spy = vi.spyOn(database, 'transaction').mockImplementation((run) => {
      let tries = 0
      return transaction((session) => {
        if (++tries > 1) startsAgain()
        return run(session)
      })
    })
    const done = work()
    await Promise.race([done, hasToWait])
    spy.mockRestore()
    return { done }
  }

  /** The subjects of the emails that wait for somebody. */
  async mailsTo(email: string): Promise<string[]> {
    return (await this.database.mails.find({ to: email }).toArray()).map((mail) => mail.subject)
  }
}
