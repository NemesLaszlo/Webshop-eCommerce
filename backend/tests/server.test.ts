import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as createTcpServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { api, type Endpoint, type ErrorDTO } from '@webshop/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readConfig } from '../src/config.ts'
import { withLease } from '../src/database/lease.ts'
import { createApp } from '../src/http/app.ts'
import { createLog } from '../src/log.ts'
import { MailService } from '../src/mail/mail.service.ts'
import { toNetwork } from '../src/shop/rateLimiter.ts'
import { PASSWORD, TestShop } from './support/shop.ts'

let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open()
})
afterAll(() => shop[Symbol.asyncDispose]())

const endpoints = Object.values(api).flatMap((group) => Object.values<Endpoint>(group))

describe('access', () => {
  it.each(endpoints.filter(({ access }) => access !== 'public').map((endpoint) => [endpoint.method, endpoint.path, endpoint] as const))(
    '%s %s is closed for visitors, and for customers if it is for admins', async (_method, _path, endpoint) => {
      const request = { params: { id: '0'.repeat(24) }, body: {} }
      expect((await shop.visitor().call(endpoint, request)).status).toBe(401)
      if (endpoint.access === 'admin') expect((await (await shop.customer()).call(endpoint, request)).status).toBe(403)
    })

  it('is refused for a page of another website', async () => {
    const customer = await shop.customer()
    const { error } = await customer.call(api.account.logout, {}, { origin: 'https://evil.example' })
    expect(error?.code).toBe('generic.foreign_origin')
  })
})

describe('the server', () => {
  it('sends the headers that protect the pages', async () => {
    const { headers } = await shop.visitor().fetch('/api/config')
    expect(headers.get('content-security-policy')).toContain("default-src 'self'")
    expect(headers.get('content-security-policy')).not.toContain('unsafe')
    expect(headers.get('x-content-type-options')).toBe('nosniff')
    expect(headers.get('x-powered-by')).toBeNull()
    expect(headers.get('cache-control')).toBe('no-store')
  })

  it('never tells its secrets', async () => {
    expect(await (await shop.visitor().fetch('/api/config')).text()).not.toMatch(/sk_|whsec_|mongodb/)
  })

  it('answers unknown addresses and broken JSON with an error of the shop', async () => {
    expect(await (await shop.visitor().fetch('/api/nothing')).json()).toMatchObject({ code: 'generic.not_found' })
    const response = await shop.visitor().fetch('/api/account/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })
    expect([response.status, ((await response.json()) as { code: string }).code]).toEqual([400, 'generic.invalid_input'])
  })

  it('blames the request and not itself when a body cannot be read', async () => {
    const headers = { 'content-type': 'application/json', 'content-encoding': 'unknown' }
    const response = await shop.visitor().fetch('/api/account/login', { method: 'POST', headers, body: '{}' })
    const { code, fields } = (await response.json()) as ErrorDTO
    expect([response.status, code, fields]).toEqual([400, 'generic.invalid_input', {}])
  })

  it('sends the start page for an unknown page, but not for a missing script', async () => {
    const webRoot = await mkdtemp(join(tmpdir(), 'webshop-'))
    await mkdir(join(webRoot, 'assets'))
    await writeFile(join(webRoot, 'index.html'), '<title>Webshop</title>')
    await writeFile(join(webRoot, 'assets/app.js'), 'start()')
    const server = createServer(createApp({ ...shop, log: createLog(shop.config), webRoot }))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const get = async (path: string) => {
      const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`)
      return [response.status, await response.text()]
    }
    try {
      expect(await get('/orders/1')).toEqual([200, '<title>Webshop</title>'])
      expect(await get('/assets/app.js')).toEqual([200, 'start()'])
      expect(await get('/assets/old.js')).toEqual([404, expect.stringContaining('generic.not_found')])
    } finally {
      server.closeAllConnections()
      server.close()
      await rm(webRoot, { recursive: true })
    }
  })

  it('uses a cookie that belongs to this host alone when it runs with https', async () => {
    await using secure = await TestShop.open({ PUBLIC_URL: 'https://shop.example' })
    const { email } = await secure.customer()
    const client = secure.visitor()
    const response = await client.fetch('/api/account/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }),
    })
    expect(response.headers.getSetCookie()[0]).toMatch(/^__Host-session=.*; Path=\/; .*Secure/)
    expect((await client.call(api.account.session, {})).data.user).toMatchObject({ email })
    const names = await Promise.all([shop, secure].map(async ({ url }) => {
      const document = (await (await fetch(new URL('/api/openapi.json', url))).json()) as { components: { securitySchemes: { session: { name: string } } } }
      return document.components.securitySchemes.session.name
    }))
    expect(names).toEqual(['session', '__Host-session'])
  })

  it('hides secrets in its log, also in the body of a request', () => {
    const lines: string[] = []
    const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line) => void lines.push(line) })
    log.info({ token: 'secret-1', user: { passwordHash: 'secret-2' }, req: { body: { password: 'secret-3', newPassword: 'secret-4', email: 'a@example.com' } } })
    expect(lines.join('')).toContain('a@example.com')
    expect(lines.join('')).not.toContain('secret-')
  })

  it('logs the path of a request, but not what somebody searches for', async () => {
    const lines: string[] = []
    const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line) => void lines.push(line) })
    const server = createServer(createApp({ ...shop, log }))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/admin/users?search=anna@example.com`)
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    expect(lines.join('')).toContain('/api/admin/users')
    expect(lines.join('')).not.toContain('anna')
  })

  it('reports its health', async () => {
    expect((await shop.visitor().fetch('/health/live')).status).toBe(200)
    expect((await shop.visitor().fetch('/health/ready')).status).toBe(200)
  })

  it('describes every endpoint in OpenAPI, without a reference that leads nowhere', async () => {
    const text = await (await shop.visitor().fetch('/api/openapi.json')).text()
    const document = JSON.parse(text) as { paths: Record<string, object>; components: { schemas: object } }
    expect(Object.values(document.paths).flatMap((path) => Object.keys(path))).toHaveLength(endpoints.length)
    const names = [...text.matchAll(/#\/components\/schemas\/(\w+)/g)].map(([, name]) => name)
    expect(names.filter((name) => !name || !(name in document.components.schemas))).toEqual([])
    expect(document.paths['/api/account/logout']).toMatchObject({ post: { responses: { 403: { description: 'generic.foreign_origin' } } } })
    expect(document.paths['/api/orders']).not.toHaveProperty('get.responses.403')
  })

  it('sends emails that wait, and keeps those that fail', async () => {
    await shop.services.mails.queue('a@example.com', { subject: 'Hello', text: 'Hello' })
    await shop.services.mails.sendQueued()
    const mail = await shop.database.mails.findOne({ to: 'a@example.com' })
    expect(mail?.attempts).toBe(1)
    expect(mail?.nextAttemptAt.getTime()).toBeGreaterThan(Date.now())
  })

  it('logs why an email failed, but not whose it is', async () => {
    // A mail server that refuses every recipient, and repeats the address as many of them do.
    const server = createTcpServer((socket) => {
      socket.write('220 ready\r\n')
      socket.on('data', (data) => socket.write(/^RCPT/m.test(String(data)) ? '550 5.1.1 <gone@example.com> does not exist\r\n' : '250 ok\r\n'))
      socket.on('error', () => {})
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const lines: string[] = []
    const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line) => void lines.push(line) })
    const smtpUrl = `smtp://127.0.0.1:${(server.address() as AddressInfo).port}`
    const mails = new MailService(shop.database, { ...shop.config, mail: { ...shop.config.mail, smtpUrl } }, log)
    await shop.database.mails.deleteMany({})
    await mails.queue('gone@example.com', { subject: 'Hello', text: 'Hello' })
    await mails.sendQueued()
    await shop.database.mails.updateMany({}, { $set: { attempts: 9, nextAttemptAt: new Date(0) } })
    await mails.sendQueued()
    mails.close()
    server.close()
    const [WARN, ERROR] = [40, 50]
    expect(lines.map((line) => JSON.parse(line) as object)).toMatchObject([
      { level: WARN, attempts: 1, code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO' }, { level: ERROR, attempts: 10, responseCode: 550 },
    ])
    expect(lines.join('')).not.toContain('gone')
  })

  it('does not keep an email for ever that nobody takes', async () => {
    const index = (await shop.database.mails.indexes()).find(({ key }) => 'nextAttemptAt' in key)
    expect(index?.expireAfterSeconds).toBe(30 * 24 * 60 * 60)
  })

  it('lets nobody else start a job that takes longer than its lease', async () => {
    const { promise, resolve } = Promise.withResolvers<void>()
    const long = withLease(shop.database, 'long', () => promise, 300)
    await new Promise((done) => setTimeout(done, 900))
    expect(await withLease(shop.database, 'long', async () => {}, 300)).toBe(false)
    resolve()
    expect(await long).toBe(true)
    expect(await withLease(shop.database, 'long', async () => {}, 300)).toBe(true)
  })
})

describe('the network of an address', () => {
  it.each([
    ['192.0.2.7', '192.0.2.7'],
    ['::ffff:192.0.2.7', '192.0.2.7'],
    ['::FFFF:c000:207', '192.0.2.7'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:0DB8:0001:0002::1', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['2001:db8::1:0:0:1', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
    ['', ''],
  ])('of %s is %s', (ip, network) => {
    expect(toNetwork(ip)).toBe(network)
  })
})

describe('settings', () => {
  const stripe = { STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_PUBLISHABLE_KEY: 'pk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec_1' }

  it('have defaults for everything but Stripe', () => {
    expect(readConfig(stripe).shop).toMatchObject({ currency: 'eur', shippingFee: 990, freeShippingFrom: null, keepOrderDataYears: 8 })
    expect(() => readConfig({})).toThrow(/STRIPE_SECRET_KEY.*\n.*STRIPE_PUBLISHABLE_KEY.*\n.*STRIPE_WEBHOOK_SECRET/)
  })

  it.each([
    ['http in production', { NODE_ENV: 'production', PUBLIC_URL: 'http://shop.example' }, /https/],
    ['a path in the address', { PUBLIC_URL: 'https://example.com/shop' }, /domain of its own/],
    ['a password in the address', { PUBLIC_URL: 'https://admin:secret@example.com' }, /user name/],
    ['a live key next to a test key', { STRIPE_SECRET_KEY: 'sk_live_1' }, /live key/],
    ['a made-up secret of the webhook next to live keys', { STRIPE_SECRET_KEY: 'sk_live_1', STRIPE_PUBLISHABLE_KEY: 'pk_live_1', STRIPE_WEBHOOK_SECRET: 'whsec_none' }, /real one/],
    ['the same with a restricted key', { STRIPE_SECRET_KEY: 'rk_live_1', STRIPE_PUBLISHABLE_KEY: 'pk_live_1', STRIPE_WEBHOOK_SECRET: 'whsec_none' }, /real one/],
    ['the stand-in for Stripe in production', { NODE_ENV: 'production', PUBLIC_URL: 'https://shop.example', STRIPE_API_URL: 'http://x' }, /only for tests/],
    ['an amount with too many decimals', { SHOP_CURRENCY: 'jpy', SHOP_SHIPPING_FEE: '9.90' }, /decimals/],
    ['a fee that no payment can have', { SHOP_SHIPPING_FEE: '1000000.00' }, /at most 999999\.99/],
    ['a limit for free shipping that no order can reach', { SHOP_FREE_SHIPPING_FROM: '1000000' }, /at most 999999\.99/],
    ['no time at all for the data of old orders', { SHOP_KEEP_ORDER_DATA_YEARS: '0' }, /SHOP_KEEP_ORDER_DATA_YEARS/],
    ['a part of a year', { SHOP_KEEP_ORDER_DATA_YEARS: '7.5' }, /SHOP_KEEP_ORDER_DATA_YEARS/],
    ['more than a hundred years', { SHOP_KEEP_ORDER_DATA_YEARS: '101' }, /SHOP_KEEP_ORDER_DATA_YEARS/],
    ['a country that is no code', { SHOP_COUNTRIES: 'Hungary' }, /two letters/],
    ['a code that no country has', { SHOP_COUNTRIES: 'HU,AA' }, /ISO/],
    ['the wrong code of the United Kingdom', { SHOP_COUNTRIES: 'HU,UK' }, /GB/],
  ])('refuse %s', (_, env, message) => {
    expect(() => readConfig({ ...stripe, ...env })).toThrow(message)
  })

  it('keep files in a folder, or where STORAGE says', () => {
    const storageOf = (env: Record<string, string>) => readConfig({ ...stripe, ...env }).storage
    expect(storageOf({})).toEqual({ kind: 'folder', folder: 'files' })
    // Docker Compose passes what is not set as empty text.
    expect(storageOf({ STORAGE: '', STORAGE_FOLDER: '', S3_BUCKET: '' })).toEqual({ kind: 'folder', folder: 'files' })
    expect(storageOf({ STORAGE: 's3', S3_BUCKET: 'b', S3_REGION: 'eu-central-1', S3_ENDPOINT: '' }))
      .toEqual({ kind: 's3', bucket: 'b', region: 'eu-central-1', endpoint: null })
    expect(storageOf({ STORAGE: 'azure', AZURE_STORAGE_CONTAINER: 'c', AZURE_STORAGE_CONNECTION_STRING: 'text' }))
      .toEqual({ kind: 'azure', container: 'c', connectionString: 'text' })
    // A storage that is not chosen can have wrong settings.
    expect(storageOf({ STORAGE: 'folder', STORAGE_FOLDER: '/data/files', S3_ENDPOINT: 'nonsense' })).toEqual({ kind: 'folder', folder: '/data/files' })
  })

  it.each([
    [{ STORAGE: 'ftp' }, /STORAGE:/],
    [{ STORAGE: 's3', S3_BUCKET: '' }, /S3_BUCKET: It is needed.*\n.*S3_REGION: It is needed/],
    [{ STORAGE: 's3', S3_BUCKET: 'my-secret', S3_REGION: 'my-secret', S3_ENDPOINT: 'my-secret' }, /S3_ENDPOINT:/],
    [{ STORAGE: 'azure', AZURE_STORAGE_CONNECTION_STRING: 'my-secret' }, /AZURE_STORAGE_CONTAINER: It is needed/],
  ])('refuse the storage %j without repeating a value', (env, message) => {
    expect(() => readConfig({ ...stripe, ...env })).toThrow(message)
    expect(() => readConfig({ ...stripe, ...env })).toThrow(/^(?!.*my-secret)/s)
  })

  it('take a made-up secret of the webhook with test keys, and a real one with live keys', () => {
    expect(readConfig({ ...stripe, STRIPE_WEBHOOK_SECRET: 'whsec_none' }).stripe.webhookSecret).toBe('whsec_none')
    const live = { STRIPE_SECRET_KEY: 'sk_live_1', STRIPE_PUBLISHABLE_KEY: 'pk_live_1', STRIPE_WEBHOOK_SECRET: `whsec_${'a'.repeat(32)}` }
    expect(readConfig(live).stripe.secretKey).toBe('sk_live_1')
  })

  it('know when strangers can open the shop', () => {
    const isOnline = (NODE_ENV: string, PUBLIC_URL: string) => readConfig({ ...stripe, NODE_ENV, PUBLIC_URL }).isOnline
    expect(isOnline('production', 'https://shop.example')).toBe(true)
    for (const host of ['localhost', '127.0.0.1', '[::1]']) expect(isOnline('production', `http://${host}:8080`)).toBe(false)
    expect(isOnline('development', 'https://shop.example')).toBe(false)
  })

  it('never repeat a secret in the message', () => {
    expect(() => readConfig({ ...stripe, STRIPE_SECRET_KEY: 'my-secret' })).toThrow(/^(?!.*my-secret)/s)
  })
})
