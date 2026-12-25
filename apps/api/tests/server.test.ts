import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { api, type Endpoint, type ErrorDTO } from '@webshop/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readConfig } from '../src/config.ts'
import { withLease } from '../src/database/lease.ts'
import { createApp } from '../src/http/app.ts'
import { createLog } from '../src/log.ts'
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

describe('settings', () => {
  const stripe = { STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_PUBLISHABLE_KEY: 'pk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec_1' }

  it('have defaults for everything but Stripe', () => {
    expect(readConfig(stripe).shop).toMatchObject({ currency: 'eur', shippingFee: 990, freeShippingFrom: null })
    expect(() => readConfig({})).toThrow(/STRIPE_SECRET_KEY.*\n.*STRIPE_PUBLISHABLE_KEY.*\n.*STRIPE_WEBHOOK_SECRET/)
  })

  it.each([
    ['http in production', { NODE_ENV: 'production', PUBLIC_URL: 'http://shop.example' }, /https/],
    ['a path in the address', { PUBLIC_URL: 'https://example.com/shop' }, /domain of its own/],
    ['a password in the address', { PUBLIC_URL: 'https://admin:secret@example.com' }, /user name/],
    ['a live key next to a test key', { STRIPE_SECRET_KEY: 'sk_live_1' }, /live key/],
    ['the stand-in for Stripe in production', { NODE_ENV: 'production', PUBLIC_URL: 'https://shop.example', STRIPE_API_URL: 'http://x' }, /only for tests/],
    ['an amount with too many decimals', { SHOP_CURRENCY: 'jpy', SHOP_SHIPPING_FEE: '9.90' }, /decimals/],
    ['a fee that no payment can have', { SHOP_SHIPPING_FEE: '1000000.00' }, /at most 999999\.99/],
    ['a limit for free shipping that no order can reach', { SHOP_FREE_SHIPPING_FROM: '1000000' }, /at most 999999\.99/],
    ['a country that is no code', { SHOP_COUNTRIES: 'Hungary' }, /two letters/],
    ['a code that no country has', { SHOP_COUNTRIES: 'HU,AA' }, /ISO/],
    ['the wrong code of the United Kingdom', { SHOP_COUNTRIES: 'HU,UK' }, /GB/],
  ])('refuse %s', (_, env, message) => {
    expect(() => readConfig({ ...stripe, ...env })).toThrow(message)
  })

  it('never repeat a secret in the message', () => {
    expect(() => readConfig({ ...stripe, STRIPE_SECRET_KEY: 'my-secret' })).toThrow(/^(?!.*my-secret)/s)
  })
})
