import { api } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Config } from '../src/config.ts'
import { createLog } from '../src/log.ts'
import { MailTemplates } from '../src/mail/templates.ts'
import { createServices } from '../src/services.ts'
import { RateLimiter } from '../src/shop/rateLimiter.ts'
import { TestShop, type TestClient } from './support/shop.ts'

const [MINUTE, HOUR, DAY] = [60_000, 60 * 60_000, 24 * 60 * 60_000]

/** A shop with other settings than the default ones, so that a value that stayed in the code is found. */
let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open({
    SESSION_LIFETIME: '1h', RESET_LINK_LIFETIME: '90m', EMAIL_LINK_LIFETIME: '7d',
    LIMIT_LOGIN: '2/1h', LIMIT_EMAIL_LINK_MAILBOX: '4/1001s', LIMIT_PASSWORD_RESET_ACCOUNT: '1/24h',
    PICTURE_MAX_MB: '1', PICTURE_MAX_MEGAPIXELS: '1', PICTURES_PER_PRODUCT: '2',
    SHOP_RESERVATION_MINUTES: '45', SHOP_LOW_STOCK: '0',
  })
})
afterAll(() => shop[Symbol.asyncDispose]())

/** The same shop after a start with other settings. */
const servicesWith = (changes: Partial<Config>) => {
  const { database, files, config } = shop
  return createServices({ database, files, log: createLog(config), config: { ...config, ...changes } })
}

it('the pages get what they show from the settings', async () => {
  expect((await shop.visitor().call(api.shop.config, {})).data).toMatchObject({
    reservationMinutes: 45, lowStock: 0, resetLinkMinutes: 90, emailLinkMinutes: 10_080, mailboxLimit: { count: 4, minutes: 17 },
    pictureMaxMb: 1, pictureMaxMegapixels: 1, picturesPerProduct: 2,
  })
  await using usual = await TestShop.open()
  expect((await usual.visitor().call(api.shop.config, {})).data).toMatchObject({
    reservationMinutes: 30, lowStock: 5, resetLinkMinutes: 60, emailLinkMinutes: 1_440, mailboxLimit: { count: 3, minutes: 60 },
    pictureMaxMb: 8, pictureMaxMegapixels: 50, picturesPerProduct: 8,
  })
})

describe('a session of one hour', () => {
  let customer: TestClient & { id: string }
  const session = () => shop.database.sessions.findOne({ userId: new ObjectId(customer.id) })
  const minutesLeft = async () => (((await session())?.expiresAt.getTime() ?? 0) - Date.now()) / MINUTE
  const setMinutesLeft = (minutes: number) =>
    shop.database.sessions.updateOne({ userId: new ObjectId(customer.id) }, { $set: { expiresAt: new Date(Date.now() + minutes * MINUTE) } })
  const visit = async () => {
    const response = await customer.fetch('/api/account/session')
    return { cookies: response.headers.getSetCookie(), body: await response.json() as { user: object | null } }
  }
  beforeEach(async () => {
    customer = await shop.customer()
  })

  it('lasts that long after signing in', async () => {
    expect(await minutesLeft()).toBeCloseTo(60, 0)
  })

  it('goes on while somebody is active, and is written down after a tenth of the time', async () => {
    await setMinutesLeft(55)
    expect((await visit()).cookies).toEqual([])
    expect(await minutesLeft()).toBeCloseTo(55, 0)
    await setMinutesLeft(53)
    const { cookies, body } = await visit()
    expect(body.user).not.toBeNull()
    expect(cookies[0]).toMatch(/^session=.+; Expires=/)
    expect(await minutesLeft()).toBeCloseTo(60, 0)
  })

  it('is over when nobody came back', async () => {
    await setMinutesLeft(-0.01)
    expect((await visit()).body.user).toBeNull()
  })

  it('is shortened at the next visit when it is from before the setting was lowered', async () => {
    await setMinutesLeft(29 * 24 * 60)
    const { cookies, body } = await visit()
    expect(body.user).not.toBeNull()
    const expires = Date.parse(/Expires=([^;]+)/.exec(cookies[0] ?? '')?.[1] ?? '')
    expect((expires - Date.now()) / MINUTE).toBeCloseTo(60, 0)
    expect(await minutesLeft()).toBeCloseTo(60, 0)
  })
})

describe('the links in emails', () => {
  const textTo = async (email: string) => (await shop.database.mails.findOne({ to: email }, { sort: { _id: -1 } }))?.text

  it('work and say so for as long as the settings say', async () => {
    const { email, id } = await shop.customer()
    await shop.visitor().call(api.account.requestPasswordReset, { body: { email } })
    const reset = await shop.database.passwordResets.findOne({ userId: new ObjectId(id) })
    expect(((reset?.expiresAt.getTime() ?? 0) - Date.now()) / MINUTE).toBeCloseTo(90, 0)
    expect(await textTo(email)).toContain('Open this link within 90 minutes to set a new password:')

    await shop.visitor().call(api.account.register, { body: { email: 'new@example.com' } })
    const link = await shop.database.emailLinks.findOne({ email: 'new@example.com' })
    expect(((link?.expiresAt.getTime() ?? 0) - Date.now()) / DAY).toBeCloseTo(7, 1)
    expect(await textTo('new@example.com')).toContain('Open this link within 7 days to finish your account:')
  })

  it('name one hour and 24 hours, which are the default', () => {
    const templates = new MailTemplates({
      publicUrl: shop.config.publicUrl, shopName: 'Webshop', settings: { ...shop.config.accounts, resetLinkLifetime: HOUR, emailLinkLifetime: DAY },
    })
    expect(templates.passwordReset('x').text).toContain('Open this link within one hour to set a new password:')
    expect(templates.confirmRegistration('x').text).toContain('Open this link within 24 hours to finish your account:')
    expect(templates.confirmNewEmail('x').text).toContain('Open this link within 24 hours to use this email address for your account.')
  })
})

describe('a limit', () => {
  it('counts as often as the setting says', async () => {
    const { email } = await shop.customer()
    const codes = []
    for (let i = 0; i < 3; i++) codes.push((await shop.visitor().call(api.account.login, { body: { email, password: 'wrong' } })).error?.code)
    expect(codes).toEqual(['account.invalid_credentials', 'account.invalid_credentials', 'generic.too_many_requests'])
  })

  it('goes on counting with another number of times, and starts from zero with another time', async () => {
    const limiterWith = (limit: number, window: number) => new RateLimiter(shop.database, { ...shop.config.limits, order: { limit, window } })
    for (let i = 0; i < 3; i++) await limiterWith(5, HOUR).allows('order', 'somebody')
    expect(await limiterWith(4, HOUR).allows('order', 'somebody')).toBe(true)
    expect(await limiterWith(4, HOUR).allows('order', 'somebody')).toBe(false)
    expect(await limiterWith(6, HOUR).allows('order', 'somebody')).toBe(true)
    expect(await limiterWith(1, 2 * HOUR).allows('order', 'somebody')).toBe(true)
    expect(await limiterWith(1, 2 * HOUR).allows('order', 'somebody')).toBe(false)
  })
})

describe('pictures', () => {
  const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#c4551a' } }).png().toBuffer()
  const addPictures = (count: number) =>
    Promise.all(Array.from({ length: count }, async () => (await shop.services.images.add(await picture(10, 10))).id))

  it('are refused above the size and the number of pixels in the settings', async () => {
    const admin = await shop.admin()
    const upload = async (body: Uint8Array<ArrayBuffer>) => {
      const response = await admin.fetch('/api/admin/images', { method: 'POST', headers: { 'content-type': 'image/png' }, body })
      return [response.status, ((await response.json()) as { code?: string }).code]
    }
    expect(await upload(new Uint8Array(1024 * 1024 + 1))).toEqual([413, 'image.too_large'])
    // As large as allowed, so it is read, and turns out to be no picture.
    expect(await upload(new Uint8Array(1024 * 1024))).toEqual([400, 'image.not_readable'])
    expect(await upload(new Uint8Array(await picture(1_000, 1_000)))).toEqual([200, undefined])
    expect(await upload(new Uint8Array(await picture(1_001, 1_000)))).toEqual([400, 'image.not_readable'])
  })

  it('of one product are at most as many as the settings say', async () => {
    const admin = await shop.admin()
    const imageIds = await addPictures(3)
    const body = { name: 'Vase', slug: 'vase', brand: 'B', category: 'C', price: 100, isActive: true, stock: 1 }
    const { error } = await admin.call(api.admin.createProduct, { body: { ...body, imageIds } })
    expect([error?.code, error?.fields]).toEqual(['generic.invalid_input', { imageIds: ['A product can have at most 2 pictures.'] }])
    expect((await admin.call(api.admin.createProduct, { body: { ...body, imageIds: imageIds.slice(1) } })).status).toBe(200)
  })

  it('can stay when a product has more from before the setting was lowered, but not grow', async () => {
    const admin = await shop.admin()
    const { products } = servicesWith({ pictures: { ...shop.config.pictures, perProduct: 4 } })
    const imageIds = await addPictures(5)
    const { id, version, name, slug, brand, category, description, price, isActive } =
      await products.create({ name: 'Bowl', slug: 'bowl', brand: 'B', category: 'C', description: '', price: 100, imageIds: imageIds.slice(0, 4), isActive: true, stock: 1 })
    const save = (count: number, at: number) => admin.call(
      api.admin.updateProduct, { params: { id }, body: { version: at, name, slug, brand, category, description, price, isActive, imageIds: imageIds.slice(0, count) } },
    )
    expect((await save(5, version)).error?.fields).toEqual({ imageIds: ['A product can have at most 4 pictures.'] })
    expect((await save(4, version)).status).toBe(200)
    expect((await save(3, version + 1)).status).toBe(200)
    expect((await save(4, version + 2)).error?.fields).toEqual({ imageIds: ['A product can have at most 3 pictures.'] })
  })
})

describe('orders and stock', () => {
  it('an order holds its goods for as long as the settings say, and keeps its end when they change', async () => {
    const [customer, product] = [await shop.customer(), await shop.product()]
    const { order } = await shop.placeOrder(customer, [{ productId: product.id, quantity: 1 }])
    expect(Date.parse(order.reservedUntil ?? '') - Date.parse(order.createdAt)).toBe(45 * MINUTE)
    // The stored end decides, whatever the settings say by now.
    const { payments } = servicesWith({ shop: { ...shop.config.shop, reservationMinutes: 5 } })
    await shop.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $set: { createdAt: new Date(Date.now() - 10 * MINUTE) } })
    await payments.closeExpired()
    expect((await customer.call(api.orders.get, { params: { id: order.id } })).data.status).toBe('pendingPayment')
  })

  it('only sold-out products are running out with 0', async () => {
    const admin = await shop.admin()
    await shop.database.products.deleteMany({})
    const soldOut = await shop.product({ stock: 0 })
    await shop.product({ stock: 1 })
    expect((await admin.call(api.admin.overview, {})).data.lowStock.map(({ id }) => id)).toEqual([soldOut.id])
    expect((await admin.call(api.admin.products, { query: { lowStock: 'true' } })).data.items.map(({ id }) => id)).toEqual([soldOut.id])
  })
})
