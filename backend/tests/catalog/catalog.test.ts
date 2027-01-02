import { readdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { api, imageUrl } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../src/app.ts'
import { createLog } from '../../src/log.ts'
import { createJobs } from '../../src/services.ts'
import { ImageService } from '../../src/services/catalog/image.service.ts'
import { PASSWORD, TestShop } from '../support/shop.ts'

let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open()
})
afterAll(() => shop[Symbol.asyncDispose]())

const picture = (width = 2_000, height = 1_000) => sharp({ create: { width, height, channels: 3, background: '#336699' } })

describe('the catalog', () => {
  it('searches, filters, sorts and counts', async () => {
    await using other = await TestShop.open()
    await other.product({ name: 'Őszi cipő', category: 'Shoes', price: 9_000, stock: 0 })
    await other.product({ name: 'Summer shoe', category: 'Shoes', price: 5_000 })
    await other.product({ name: 'Red bag', category: 'Bags', price: 7_000 })
    await other.product({ name: 'Secret', category: 'Bags', isActive: false })
    const names = async (query: object) => (await other.visitor().call(api.catalog.products, { query })).data.items.map((item) => item.name)

    expect(await names({ search: 'CIPO oszi' })).toEqual(['Őszi cipő'])
    expect(await names({ search: '.*' })).toEqual([])
    expect(await names({ search: 's u m m e r s h o e x' })).toEqual([])
    expect(await names({ category: 'Shoes', order: 'priceAscending' })).toEqual(['Summer shoe', 'Őszi cipő'])
    expect(await names({ inStock: 'true', order: 'priceDescending' })).toEqual(['Red bag', 'Summer shoe'])
    expect(await names({ minPrice: 6_000, maxPrice: 8_000 })).toEqual(['Red bag'])
    expect((await other.visitor().call(api.catalog.categories, {})).data).toEqual([{ name: 'Bags', productCount: 1 }, { name: 'Shoes', productCount: 2 }])

    const pages = await Promise.all([1, 2].map((page) => other.visitor().call(api.catalog.products, { query: { page, pageSize: 2 } })))
    expect(pages.map(({ data }) => [data.items.length, data.totalCount])).toEqual([[2, 3], [1, 3]])
  })

  it('hides products that are not active', async () => {
    const { slug } = await shop.product({ isActive: false })
    expect((await shop.visitor().call(api.catalog.product, { params: { slug } })).error?.code).toBe('product.not_found')
  })

  it('takes no query operators from the address', async () => {
    const { category } = await shop.product()
    // Read as an unknown parameter with a strange name, not as a condition.
    const response = await shop.visitor().fetch(`/api/products?category[$ne]=${category}`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual((await shop.visitor().call(api.catalog.products, {})).data)
    expect((await shop.visitor().fetch('/api/products?page=0')).status).toBe(400)
  })
})

describe('editing products', () => {
  it('does not overwrite the work of somebody else', async () => {
    const admin = await shop.admin()
    const { id, version, name, slug, brand, category, description, imageIds, isActive } = await shop.product()
    const body = { version, name, slug, brand, category, description, imageIds, isActive, price: 111 }
    expect((await admin.call(api.admin.updateProduct, { params: { id }, body })).data).toMatchObject({ price: 111, version: version + 1 })
    expect((await admin.call(api.admin.updateProduct, { params: { id }, body: { ...body, price: 222 } })).error?.code).toBe('product.changed_meanwhile')
  })

  it('is not disturbed by orders that change the stock', async () => {
    const admin = await shop.admin()
    const { id, version, name, slug, brand, category, description, imageIds, isActive } = await shop.product({ stock: 10 })
    await shop.placeOrder(await shop.customer(), [{ productId: id, quantity: 4 }])
    const body = { version, name, slug, brand, category, description, imageIds, isActive, price: 999 }
    expect((await admin.call(api.admin.updateProduct, { params: { id }, body })).data.stock).toBe(6)
    expect((await admin.call(api.admin.adjustStock, { params: { id }, body: { adjustmentId: crypto.randomUUID(), change: 5 } })).data.stock).toBe(11)
    expect((await admin.call(api.admin.adjustStock, { params: { id }, body: { adjustmentId: crypto.randomUUID(), change: -12 } })).error?.code).toBe('product.insufficient_stock')
  })

  it('counts a change of the stock once, however often it is sent', async () => {
    const admin = await shop.admin()
    const { id } = await shop.product({ stock: 10 })
    const send = (change: number, adjustmentId: string) => admin.call(api.admin.adjustStock, { params: { id }, body: { adjustmentId, change } })
    const first = crypto.randomUUID()
    const answers = await Promise.all([1, 2, 3].map(() => send(-3, first)))
    expect(answers.map(({ status, data }) => [status, data.stock])).toEqual([[200, 7], [200, 7], [200, 7]])
    // Also when there would not be enough for a second time.
    const second = crypto.randomUUID()
    for (let i = 0; i < 2; i++) expect((await send(-7, second)).data.stock).toBe(0)
    for (let i = 0; i < 25; i++) await send(1, crypto.randomUUID())
    expect(await shop.stockOf(id)).toBe(25)
    expect((await shop.database.products.findOne({ _id: new ObjectId(id) }))?.lastAdjustmentIds).toHaveLength(20)
  })

  it('finds the active and the inactive ones', async () => {
    const admin = await shop.admin()
    const word = `Lamp${crypto.randomUUID().slice(0, 8)}`
    await shop.product({ name: `${word} on` })
    await shop.product({ name: `${word} off`, isActive: false })
    const find = async (isActive?: 'true' | 'false') =>
      (await admin.call(api.admin.products, { query: { search: word, isActive } })).data.items.map(({ name }) => name.split(' ')[1]).sort()
    expect([await find(), await find('true'), await find('false')]).toEqual([['off', 'on'], ['on'], ['off']])
  })

  it('refuses an address that is taken', async () => {
    const admin = await shop.admin()
    const { slug } = await shop.product()
    const body = { name: 'Twin', slug, brand: 'B', category: 'C', price: 100, imageIds: [], isActive: true, stock: 1 }
    expect((await admin.call(api.admin.createProduct, { body })).error?.code).toBe('product.slug_taken')
  })
})

describe('pictures', () => {
  const upload = (client: Awaited<ReturnType<TestShop['admin']>>, body: string | Uint8Array<ArrayBuffer>) =>
    client.fetch('/api/admin/images', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body })
  /** Adds a small picture without a request. */
  const add = async () => (await shop.services.images.add(await picture(10, 10).png().toBuffer())).id
  /** As if all pictures were used for the last time so many hours ago. */
  const makeOld = (hours = 1_000) => shop.database.images.updateMany({}, { $set: { usedAt: new Date(Date.now() - hours * 60 * 60_000) } })
  const filesOf = async (id: string) => (await readdir(join(shop.folder, 'images'))).filter((name) => name.includes(id)).sort()

  it('are made smaller, lose their metadata and are kept by browsers', async () => {
    const admin = await shop.admin()
    const file = await picture().withExif({ IFD0: { Copyright: 'somebody' } }).jpeg().toBuffer()
    const { id } = (await (await upload(admin, new Uint8Array(file))).json()) as { id: string }
    const response = await shop.visitor().fetch(imageUrl(id, 'small'))
    expect(response.headers.get('content-type')).toBe('image/webp')
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    const metadata = await sharp(await response.arrayBuffer()).metadata()
    expect(metadata).toMatchObject({ format: 'webp', width: 480, height: 240 })
    expect(metadata.exif).toBeUndefined()
  })

  it.each([
    ['a web page', '<html><script>alert(1)</script></html>'],
    ['a vector drawing, which can contain scripts', '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><script>alert(1)</script></svg>'],
    ['nothing', ''],
  ])('refuse %s', async (_, body) => {
    const response = await upload(await shop.admin(), body)
    expect([response.status, ((await response.json()) as { code: string }).code]).toEqual([400, 'image.not_readable'])
  })

  it('are read without the session, so that no cache can store the cookie of somebody', async () => {
    const admin = await shop.admin()
    const { id } = (await (await upload(admin, new Uint8Array(await picture().jpeg().toBuffer()))).json()) as { id: string }
    // On its next request, this session would be renewed with a new cookie.
    const expiresAt = new Date(Date.now() + 24 * 60 * 60_000)
    await shop.database.sessions.updateMany({ userId: new ObjectId(admin.id) }, { $set: { expiresAt } })
    for (const address of [imageUrl(id, 'small'), imageUrl('0'.repeat(24), 'small')]) {
      for (const cookie of [admin.cookie, 'session=unknown']) {
        expect((await shop.visitor().fetch(address, { headers: { cookie } })).headers.getSetCookie()).toEqual([])
      }
    }
    expect(await shop.database.sessions.findOne({ userId: new ObjectId(admin.id) })).toMatchObject({ expiresAt })
    expect((await admin.fetch('/api/account/session')).headers.getSetCookie()).toHaveLength(1)
    expect((await upload(shop.visitor() as typeof admin, new Uint8Array(1))).status).toBe(401)
  })

  it('can be JPEG, PNG and WebP, which are the formats that the message names', async () => {
    const admin = await shop.admin()
    const file = picture()
    for (const good of [file.clone().jpeg(), file.clone().png(), file.clone().webp()]) {
      expect((await upload(admin, new Uint8Array(await good.toBuffer()))).status).toBe(200)
    }
    const response = await upload(admin, new Uint8Array(await file.clone().avif().toBuffer()))
    const { code, message } = (await response.json()) as { code: string; message: string }
    expect([code, message]).toEqual(['image.not_readable', 'This file is not a picture that can be used. Use JPEG, PNG or WebP.'])
  })

  it('are too large above 8 MB, and only pictures are called so', async () => {
    const admin = await shop.admin()
    const codeOf = async (response: Response) => [response.status, ((await response.json()) as { code: string }).code]
    expect(await codeOf(await upload(admin, new Uint8Array(8 * 1024 * 1024 + 1)))).toEqual([413, 'image.too_large'])
    const body = JSON.stringify({ name: 'x'.repeat(200_000) })
    const response = await admin.fetch('/api/admin/products', { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    expect(await codeOf(response)).toEqual([400, 'generic.invalid_input'])
  })

  it('appear only once for a product', async () => {
    const admin = await shop.admin()
    const { id } = (await (await upload(admin, new Uint8Array(await picture(10, 10).png().toBuffer()))).json()) as { id: string }
    const body = { name: 'Twins', slug: 'twins', brand: 'B', category: 'C', price: 100, imageIds: [id, id], isActive: true, stock: 1 }
    expect(Object.keys((await admin.call(api.admin.createProduct, { body })).error?.fields ?? {})).toEqual(['imageIds'])
  })

  it('come only from admins', async () => {
    const file = new Uint8Array(await picture(10, 10).png().toBuffer())
    expect((await shop.visitor().fetch('/api/admin/images', { method: 'POST', body: file })).status).toBe(401)
    expect((await upload(await shop.customer(), file)).status).toBe(403)
  })

  it('are deleted when nothing shows them', async () => {
    const admin = await shop.admin()
    const file = new Uint8Array(await picture(10, 10).png().toBuffer())
    const [used, unused] = await Promise.all([1, 2].map(async () => ((await (await upload(admin, file)).json()) as { id: string }).id))
    await shop.product({ imageIds: [used ?? ''] })
    await makeOld()
    // As the schedule does it.
    await createJobs(shop.services).find(({ name }) => name === 'delete-unused-images')?.run()
    expect((await shop.visitor().fetch(imageUrl(used ?? '', 'small'))).status).toBe(200)
    expect((await shop.visitor().fetch(imageUrl(unused ?? '', 'small'))).status).toBe(404)
    expect(await shop.database.images.countDocuments({ _id: new ObjectId(unused) })).toBe(0)
    expect(await filesOf(unused ?? '')).toEqual([])
  })

  it('are not deleted while a product is being saved with them', async () => {
    const id = await add()
    await makeOld()
    await shop.services.images.reserve([new ObjectId(id)])
    await shop.services.images.deleteUnused()
    expect((await shop.visitor().fetch(imageUrl(id, 'small'))).status).toBe(200)
  })

  it('are files, and the database only knows that they are there', async () => {
    const id = await add()
    expect(await filesOf(id)).toEqual([`${id}-large.webp`, `${id}-small.webp`])
    expect(await shop.database.images.findOne({ _id: new ObjectId(id) }))
      .toEqual({ _id: new ObjectId(id), usedAt: expect.any(Date) as Date, isDeleting: false })
  })

  it.each([0, 1])('leave nothing behind when the server stops after %i of their files', async (savedFiles) => {
    let count = 0
    const images = new ImageService(shop.database, shop.filesWith({
      save: async (name, content) => {
        if (count++ === savedFiles) throw new Error('The server stopped')
        await shop.files.save(name, content)
      },
    }), shop.config.pictures)
    const known = (await shop.database.images.distinct('_id')).map(String)
    await expect(images.add(await picture(10, 10).png().toBuffer())).rejects.toThrow('The server stopped')
    const id = (await shop.database.images.distinct('_id')).map(String).find((one) => !known.includes(one)) ?? ''
    expect(await filesOf(id)).toHaveLength(savedFiles)
    await makeOld()
    await shop.services.images.deleteUnused()
    expect(await shop.database.images.countDocuments({ _id: new ObjectId(id) })).toBe(0)
    expect(await filesOf(id)).toEqual([])
  })

  it('are refused for a product as soon as their files are being deleted', async () => {
    const id = await add()
    await makeOld()
    const { promise: isDeleting, resolve: started } = Promise.withResolvers<void>()
    const { promise: maySave, resolve: goOn } = Promise.withResolvers<void>()
    const images = new ImageService(shop.database, shop.filesWith({
      delete: async (name) => {
        started()
        await maySave
        await shop.files.delete(name)
      },
    }), shop.config.pictures)
    const job = images.deleteUnused()
    await isDeleting
    // An admin whose form was open for a day saves it in this moment.
    await expect(shop.product({ imageIds: [id] })).rejects.toMatchObject({ code: 'image.not_found' })
    goOn()
    await job
    expect(await filesOf(id)).toEqual([])
  })

  it('are deleted by the next run when the storage did not answer', async () => {
    const id = await add()
    await makeOld()
    const broken = new ImageService(shop.database, shop.filesWith({ delete: () => Promise.reject(new Error('Out of order')) }), shop.config.pictures)
    await expect(broken.deleteUnused()).rejects.toMatchObject({ cause: { message: 'Out of order' } })
    expect((await shop.database.images.findOne({ _id: new ObjectId(id) }))?.isDeleting).toBe(true)
    await shop.services.images.deleteUnused()
    expect([await shop.database.images.countDocuments({ _id: new ObjectId(id) }), await filesOf(id)]).toEqual([0, []])
  })

  it('are deleted although the file of another one is locked, and the job fails once', async () => {
    const ids = [await add(), await add(), await add()]
    const [, locked = ''] = ids
    await makeOld()
    const images = new ImageService(shop.database, shop.filesWith({
      delete: (name) => (name === `images/${locked}-large.webp` ? Promise.reject(new Error('It is locked')) : shop.files.delete(name)),
    }), shop.config.pictures)
    await expect(images.deleteUnused()).rejects.toMatchObject({
      message: `Pictures that could not be deleted: 1. The first one: ${locked}`, cause: { message: 'It is locked' },
    })
    expect(await Promise.all(ids.map(async (id) => (await filesOf(id)).length))).toEqual([0, 1, 0])
    expect((await shop.database.images.distinct('_id')).map(String).filter((id) => ids.includes(id))).toEqual([locked])
    // Later, when nobody locks it any more.
    await shop.services.images.deleteUnused()
    expect(await filesOf(locked)).toEqual([])
  })

  it('stay for a day after a product stopped showing them, so that a backup of the files still has them', async () => {
    const admin = await shop.admin()
    const [dropped, kept] = [await add(), await add()]
    const { id, version, name, slug, brand, category, description, price, isActive } = await shop.product({ imageIds: [dropped, kept] })
    await makeOld()
    const body = { version, name, slug, brand, category, description, price, isActive, imageIds: [kept] }
    expect((await admin.call(api.admin.updateProduct, { params: { id }, body })).status).toBe(200)
    await shop.services.images.deleteUnused()
    expect(await filesOf(dropped)).toHaveLength(2)

    await makeOld(25)
    await shop.services.images.deleteUnused()
    expect([(await filesOf(dropped)).length, (await filesOf(kept)).length]).toEqual([0, 2])
  })

  it('that cannot be read are an error of their own, and the shop goes on', async () => {
    const id = await add()
    const lines: string[] = []
    const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line) => void lines.push(line) })
    const images = new ImageService(shop.database, shop.filesWith({ read: () => Promise.reject(new Error('Out of order')) }), shop.config.pictures)
    const server = createServer(createApp({ ...shop, services: { ...shop.services, images }, log }))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const get = (path: string) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`)
      const response = await get(imageUrl(id, 'small'))
      expect([response.status, response.headers.get('cache-control')]).toEqual([500, 'no-store'])
      expect(await response.text()).not.toContain('Out of order')
      expect(lines.map((line) => JSON.parse(line) as object)).toMatchObject([{ level: 50, err: { message: 'Out of order' } }])
      expect([(await get('/api/products')).status, (await get('/health/ready')).status]).toEqual([200, 200])
    } finally {
      server.closeAllConnections()
      server.close()
    }
  })
})

describe('reviews', () => {
  it('come only from customers who bought the product, one from each', async () => {
    const [customer, other] = [await shop.customer('Anna'), await shop.customer('Béla')]
    const product = await shop.product()
    const params = { id: product.id }
    const { intentId } = await shop.placeOrder(customer, [{ productId: product.id, quantity: 1 }])
    expect((await customer.call(api.catalog.saveReview, { params, body: { rating: 5 } })).error?.code).toBe('review.purchase_needed')
    await shop.pay(intentId)
    expect((await customer.call(api.catalog.saveReview, { params, body: { rating: 5 } })).status).toBe(200)
    expect((await customer.call(api.catalog.saveReview, { params, body: { rating: 2, comment: 'It broke.' } })).status).toBe(200)
    expect((await other.call(api.catalog.saveReview, { params, body: { rating: 1 } })).error?.code).toBe('review.purchase_needed')

    const second = await shop.placeOrder(other, [{ productId: product.id, quantity: 1 }])
    await shop.pay(second.intentId)
    await other.call(api.catalog.saveReview, { params, body: { rating: 5 } })
    expect((await shop.visitor().call(api.catalog.product, { params: { slug: product.slug } })).data).toMatchObject({ rating: 3.5, reviewCount: 2 })

    const { data } = await shop.visitor().call(api.catalog.reviews, { params })
    const bad = data.items.find((review) => review.author === 'Anna')
    await (await shop.admin()).call(api.admin.deleteReview, { params: { id: bad?.id ?? '' } })
    expect((await shop.visitor().call(api.catalog.product, { params: { slug: product.slug } })).data).toMatchObject({ rating: 5, reviewCount: 1 })
  })

  const buyer = async () => {
    const customer = await shop.customer()
    const product = await shop.product()
    await shop.pay((await shop.placeOrder(customer, [{ productId: product.id, quantity: 1 }])).intentId)
    return { customer, product, params: { id: product.id } }
  }

  it('are counted once when the same customer sends the first one many times at once', async () => {
    const { customer, product, params } = await buyer()
    const answers = await Promise.all([1, 2, 3, 4, 5].map((rating) => customer.call(api.catalog.saveReview, { params, body: { rating } })))
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200, 200])
    const [review] = (await shop.visitor().call(api.catalog.reviews, { params })).data.items
    expect((await shop.visitor().call(api.catalog.product, { params: { slug: product.slug } })).data).toMatchObject({ rating: review?.rating, reviewCount: 1 })
  })

  it('are hidden together with their product', async () => {
    const { customer, params } = await buyer()
    await customer.call(api.catalog.saveReview, { params, body: { rating: 5 } })
    await shop.database.products.updateOne({ _id: new ObjectId(params.id) }, { $set: { isActive: false } })
    expect((await shop.visitor().call(api.catalog.reviews, { params })).error?.code).toBe('product.not_found')
    expect((await customer.call(api.catalog.ownReview, { params })).error?.code).toBe('product.not_found')
  })

  it('of a product that is not for sale can be seen and removed by admins', async () => {
    const { customer, product, params } = await buyer()
    const { data: review } = await customer.call(api.catalog.saveReview, { params, body: { rating: 1, comment: 'Rude' } })
    await shop.database.products.updateOne({ _id: new ObjectId(product.id) }, { $set: { isActive: false } })
    const admin = await shop.admin()
    expect((await admin.call(api.admin.reviews, { params })).data).toMatchObject({ totalCount: 1, items: [{ id: review.id, comment: 'Rude' }] })
    await admin.call(api.admin.deleteReview, { params: { id: review.id } })
    expect((await admin.call(api.admin.reviews, { params })).data.items).toEqual([])
    expect((await admin.call(api.admin.reviews, { params: { id: '0'.repeat(24) } })).error?.code).toBe('product.not_found')
  })

  it('are not written for an account that was deleted in the meantime', async () => {
    const { customer, params } = await buyer()
    await customer.call(api.account.delete, { body: { password: PASSWORD } })
    const caller = { id: new ObjectId(customer.id), name: 'Anna Kiss', email: customer.email, role: 'customer' as const }
    await expect(shop.services.reviews.save(new ObjectId(params.id), caller, { rating: 5, comment: '' })).rejects.toMatchObject({ code: 'account.not_signed_in' })
    expect((await shop.visitor().call(api.catalog.reviews, { params })).data.items).toEqual([])
  })
})
