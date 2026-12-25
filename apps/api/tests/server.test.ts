import { api, type Endpoint } from '@webshop/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readConfig } from '../src/config.ts'
import { TestShop } from './support/shop.ts'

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
  })

  it('sends emails that wait, and keeps those that fail', async () => {
    await shop.services.mails.queue('a@example.com', { subject: 'Hello', text: 'Hello' })
    // Nothing listens on this port.
    await shop.services.mails.sendQueued()
    const mail = await shop.database.mails.findOne({ to: 'a@example.com' })
    expect(mail?.attempts).toBe(1)
    expect(mail?.nextAttemptAt.getTime()).toBeGreaterThan(Date.now())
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
    ['a live key next to a test key', { STRIPE_SECRET_KEY: 'sk_live_1' }, /live key/],
    ['the stand-in for Stripe in production', { NODE_ENV: 'production', PUBLIC_URL: 'https://shop.example', STRIPE_API_URL: 'http://x' }, /only for tests/],
    ['an amount with too many decimals', { SHOP_CURRENCY: 'jpy', SHOP_SHIPPING_FEE: '9.90' }, /decimals/],
    ['a country that is no code', { SHOP_COUNTRIES: 'Hungary' }, /two letters/],
  ])('refuse %s', (_, env, message) => {
    expect(() => readConfig({ ...stripe, ...env })).toThrow(message)
  })

  it('never repeat a secret in the message', () => {
    expect(() => readConfig({ ...stripe, STRIPE_SECRET_KEY: 'my-secret' })).toThrow(/^(?!.*my-secret)/s)
  })
})
