import { api, MAX_AMOUNT, type CreateOrderDTO } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ADDRESS, TestShop } from './support/shop.ts'

let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open({ SHOP_FREE_SHIPPING_FROM: '100' })
})
afterAll(() => shop[Symbol.asyncDispose]())

const checkout = (productId: string, quantity: number, expectedTotal: number, more: Partial<CreateOrderDTO> = {}): { body: CreateOrderDTO } => ({
  body: { checkoutId: crypto.randomUUID(), items: [{ productId, quantity }], shippingAddress: ADDRESS, expectedTotal, ...more },
})

describe('the cart', () => {
  it('has the prices of the server and says what cannot be bought', async () => {
    const plenty = await shop.product({ price: 3_000, stock: 9 })
    const few = await shop.product({ price: 2_000, stock: 1 })
    const gone = await shop.product({ isActive: false })
    const items = [{ productId: plenty.id, quantity: 2 }, { productId: few.id, quantity: 3 }, { productId: gone.id, quantity: 1 }]
    const { data } = await shop.visitor().call(api.orders.quote, { body: { items } })
    expect(data).toMatchObject({
      lines: [{ productId: plenty.id, unitPrice: 3_000, available: 9 }, { productId: few.id, quantity: 3, available: 1 }],
      missingProductIds: [gone.id],
      totals: { items: 12_000, shipping: 0, total: 12_000 },
      canOrder: false,
    })
  })

  it('can cost more than one payment may be, but then it cannot be ordered', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ price: MAX_AMOUNT })
    const { data } = await customer.call(api.orders.quote, { body: { items: [{ productId: product.id, quantity: 2 }] } })
    expect(data).toMatchObject({ totals: { total: 2 * MAX_AMOUNT }, canOrder: false })
    const { status, error } = await customer.call(api.orders.create, checkout(product.id, 2, data.totals.total))
    expect([status, error?.fields]).toEqual([400, { expectedTotal: ['This is more than one order can cost. Please order less at once.'] }])
    expect((await customer.call(api.orders.quote, { body: { items: [{ productId: product.id, quantity: 1 }] } })).data.canOrder).toBe(true)
  })

  it('refuses nonsense', async () => {
    const { id } = await shop.product()
    for (const quantity of [0, -1, 1.5, 100]) {
      expect((await shop.visitor().call(api.orders.quote, { body: { items: [{ productId: id, quantity }] } })).status).toBe(400)
    }
    const twice = { items: [{ productId: id, quantity: 1 }, { productId: id, quantity: 1 }] }
    expect((await shop.visitor().call(api.orders.quote, { body: twice })).status).toBe(400)
  })
})

describe('placing an order', () => {
  it('sells the last piece once, however many people want it', async () => {
    const product = await shop.product({ price: 2_500, stock: 3 })
    const customers = []
    for (let i = 0; i < 8; i++) customers.push(await shop.customer())
    const answers = await Promise.all(customers.map((customer) => customer.call(api.orders.create, checkout(product.id, 1, 3_490))))
    expect(answers.filter((answer) => answer.status === 200)).toHaveLength(3)
    expect(answers.filter((answer) => answer.error?.code === 'product.insufficient_stock')).toHaveLength(5)
    expect(await shop.stockOf(product.id)).toBe(0)
    expect(new Set(answers.flatMap((answer) => (answer.error ? [] : [answer.data.number]))).size).toBe(3)
  })

  it('takes nothing when one of the products is missing', async () => {
    const customer = await shop.customer()
    const [first, second] = [await shop.product({ stock: 5 }), await shop.product({ stock: 0 })]
    const items = [{ productId: first.id, quantity: 1 }, { productId: second.id, quantity: 1 }]
    expect((await customer.call(api.orders.create, checkout(first.id, 1, 5_990, { items }))).error?.code).toBe('product.insufficient_stock')
    expect(await shop.stockOf(first.id)).toBe(5)
  })

  it('refuses a total that is not the real one', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ price: 2_500 })
    expect((await customer.call(api.orders.create, checkout(product.id, 1, 1))).error?.code).toBe('order.total_changed')
    expect(await shop.stockOf(product.id)).toBe(10)
  })

  it('returns the same order when the same checkout is sent again', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ price: 2_500 })
    const request = checkout(product.id, 1, 3_490)
    const answers = await Promise.all([1, 2, 3].map(() => customer.call(api.orders.create, request)))
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200])
    expect(new Set(answers.map((answer) => answer.data.id)).size).toBe(1)
    expect(await shop.stockOf(product.id)).toBe(9)
    const different = { body: { ...request.body, items: [{ productId: product.id, quantity: 2 }], expectedTotal: 5_990 } }
    expect((await customer.call(api.orders.create, different)).error?.code).toBe('order.checkout_reused')
  })

  it('does not take the same checkout for an older one when both requests cross', async () => {
    const customer = await shop.customer()
    const request = checkout((await shop.product({ price: 2_500 })).id, 1, 3_490)
    const first = await customer.call(api.orders.create, request)
    // As if the second request had looked for the order just before the first one saved it.
    vi.spyOn(shop.database.orders, 'findOne').mockResolvedValueOnce(null)
    const second = await customer.call(api.orders.create, request)
    vi.restoreAllMocks()
    expect(second.data).toMatchObject({ id: first.data.id, status: 'pendingPayment' })
  })

  it('closes the unpaid order of the same customer, so that its goods are free', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ stock: 1 })
    const first = await shop.placeOrder(customer, [{ productId: product.id, quantity: 1 }])
    const second = await shop.placeOrder(customer, [{ productId: product.id, quantity: 1 }])
    expect((await customer.call(api.orders.get, { params: { id: first.order.id } })).data).toMatchObject({ status: 'cancelled', cancelReason: 'newCheckout' })
    expect(second.order).toMatchObject({ cancelledAt: null, cancelReason: null })
    expect(second.order.status).toBe('pendingPayment')
    expect(await shop.stockOf(product.id)).toBe(0)
  })

  it('is refused after ten that were given up, so that nobody holds the goods for ever', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ price: 2_500 })
    const order = () => customer.call(api.orders.create, checkout(product.id, 1, 3_490))
    const own = { 'customer.id': new ObjectId(customer.id) }
    for (let i = 0; i < 11; i++) expect((await order()).status).toBe(200)
    expect(await shop.database.orders.countDocuments({ ...own, status: 'cancelled' })).toBe(10)

    const { status, error } = await order()
    expect([status, error?.code]).toEqual([429, 'order.too_many_unpaid'])
    // The one that is still open can be paid.
    const open = await shop.database.orders.findOne({ ...own, status: 'pendingPayment' })
    expect((await customer.call(api.orders.startPayment, { params: { id: open?._id.toHexString() ?? '' } })).status).toBe(200)
    // Others are not affected.
    expect((await (await shop.customer()).call(api.orders.create, checkout(product.id, 1, 3_490))).status).toBe(200)

    const one = { ...own, status: 'cancelled' } as const
    const old = await shop.database.orders.findOneAndUpdate(one, { $set: { createdAt: new Date(Date.now() - 25 * 60 * 60_000) } })
    expect((await order()).status).toBe(200)
    // The new order has closed the open one, so there are ten again. Now one of them was the fault of the shop, and then one was paid too late.
    expect((await order()).error?.code).toBe('order.too_many_unpaid')
    const recent = { ...one, _id: { $ne: old?._id ?? new ObjectId() } }
    await shop.database.orders.updateOne(recent, { $set: { cancelReason: 'shop' } })
    expect((await order()).status).toBe(200)
    expect((await order()).error?.code).toBe('order.too_many_unpaid')
    const refund = { id: 'late', stripeRefundId: null, amount: 3_490, status: 'succeeded' as const, reason: '', createdAt: new Date() }
    await shop.database.orders.updateOne({ ...recent, cancelReason: 'newCheckout' }, { $set: { refunds: [refund] } })
    expect((await order()).status).toBe(200)
  })

  it('leaves one unpaid order when several checkouts start at once', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ price: 2_500 })
    const answers = await Promise.all([1, 2, 3, 4].map(() => customer.call(api.orders.create, checkout(product.id, 1, 3_490))))
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200])
    const { items } = (await customer.call(api.orders.list, {})).data
    expect(items.map((item) => item.status).sort()).toEqual(['cancelled', 'cancelled', 'cancelled', 'pendingPayment'])
    expect(await shop.stockOf(product.id)).toBe(9)
  })

  it('takes a new order while the bank works on the payment of another one', async () => {
    const customer = await shop.customer()
    const items = [{ productId: (await shop.product()).id, quantity: 1 }]
    const first = await shop.placeOrder(customer, items)
    shop.stripe.setIntent(first.intentId, 'processing')
    const second = await shop.placeOrder(customer, items)
    expect(second.order.status).toBe('pendingPayment')
    expect((await customer.call(api.orders.get, { params: { id: first.order.id } })).data).toMatchObject({ status: 'pendingPayment', isPaymentProcessing: true })
  })

  it('takes a new order while Stripe does not answer', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ price: 2_500 })
    const first = await shop.placeOrder(customer, [{ productId: product.id, quantity: 1 }])
    shop.stripe.isDown = true
    const { status } = await customer.call(api.orders.create, checkout(product.id, 1, 3_490))
    shop.stripe.isDown = false
    expect(status).toBe(200)
    expect((await customer.call(api.orders.get, { params: { id: first.order.id } })).data.status).toBe('pendingPayment')
  })

  it('ships only to the countries of the shop', async () => {
    const customer = await shop.customer()
    const product = await shop.product()
    const { error } = await customer.call(api.orders.create, checkout(product.id, 1, 3_490, { shippingAddress: { ...ADDRESS, country: 'US' } }))
    expect(error?.code).toBe('order.country_not_served')
  })

  it('keeps the name and the price when the product changes later', async () => {
    const customer = await shop.customer()
    const product = await shop.product({ name: 'Old name', price: 2_500 })
    const { order } = await shop.placeOrder(customer, [{ productId: product.id, quantity: 1 }])
    const { id, name, slug, brand, category, description, imageIds, isActive, version } = product
    await shop.services.products.update(new ObjectId(id), { slug, brand, category, description, imageIds, isActive, version, name: `New ${name}`, price: 9_900 })
    expect((await customer.call(api.orders.get, { params: { id: order.id } })).data.lines).toMatchObject([{ name: 'Old name', unitPrice: 2_500 }])
  })
})

describe('an order of somebody else', () => {
  it('cannot be read, paid or cancelled', async () => {
    const { order } = await shop.placeOrder(await shop.customer(), [{ productId: (await shop.product()).id, quantity: 1 }])
    const stranger = await shop.customer()
    for (const endpoint of [api.orders.get, api.orders.startPayment, api.orders.refreshPayment, api.orders.cancel]) {
      expect((await stranger.call(endpoint, { params: { id: order.id } })).error?.code).toBe('order.not_found')
    }
    expect((await stranger.call(api.orders.list, {})).data.totalCount).toBe(0)
  })
})

describe('the way of the parcel', () => {
  it('goes from paid to shipped to delivered, and in no other order', async () => {
    const customer = await shop.customer()
    const admin = await shop.admin('Béla')
    const { order, intentId } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    const params = { id: order.id }
    const body = { carrier: 'GLS', trackingNumber: 'A1' }
    expect((await admin.call(api.admin.shipOrder, { params, body })).error?.code).toBe('order.wrong_status')
    await shop.pay(intentId)
    expect((await admin.call(api.admin.deliverOrder, { params })).error?.code).toBe('order.wrong_status')
    expect((await admin.call(api.admin.shipOrder, { params, body })).data).toMatchObject({ status: 'shipped', shipment: body })
    expect((await admin.call(api.admin.shipOrder, { params, body })).error?.code).toBe('order.wrong_status')
    const { data } = await admin.call(api.admin.deliverOrder, { params })
    expect(data.status).toBe('delivered')
    expect(data.events.map((event) => [event.type, event.by])).toEqual([['created', 'Anna Kiss'], ['paid', null], ['shipped', 'Béla'], ['delivered', 'Béla']])
    expect(await shop.mailsTo(customer.email)).toHaveLength(2)
  })

  it('does not begin when the goods are back in the stock', async () => {
    await using other = await TestShop.open()
    const admin = await other.admin()
    const { order, intentId } = await other.placeOrder(await other.customer(), [{ productId: (await other.product()).id, quantity: 1 }])
    await other.pay(intentId)
    const params = { id: order.id }
    await admin.call(api.admin.refundOrder, { params, body: { refundId: crypto.randomUUID(), amount: 1_000, reason: 'Changed their mind', restock: true } })
    expect((await admin.call(api.admin.shipOrder, { params, body: { carrier: 'GLS' } })).error?.code).toBe('order.wrong_status')
    expect((await admin.call(api.admin.order, { params })).data.isToBeShipped).toBe(false)
    // The overview counts the orders that its link shows.
    const toShip = async () => ({
      count: (await admin.call(api.admin.overview, {})).data.toShipCount,
      ids: (await admin.call(api.admin.orders, { query: { toShip: 'true' } })).data.items.map(({ id }) => id),
    })
    expect(await toShip()).toEqual({ count: 0, ids: [] })
    const second = await other.placeOrder(await other.customer(), [{ productId: (await other.product()).id, quantity: 1 }])
    expect(await toShip()).toEqual({ count: 0, ids: [] })
    await other.pay(second.intentId)
    expect(await toShip()).toEqual({ count: 1, ids: [second.order.id] })
  })

  it('does not begin when all of the money goes back or is owed, but does when only a part is', async () => {
    await using other = await TestShop.open()
    const [admin, customer] = [await other.admin(), await other.customer()]
    const paid = async () => {
      const { order, intentId } = await other.placeOrder(customer, [{ productId: (await other.product()).id, quantity: 1 }])
      await other.pay(intentId)
      const params = { id: order.id }
      return {
        id: order.id, total: order.totals.total,
        refund: (amount: number) => admin.call(api.admin.refundOrder, { params, body: { refundId: crypto.randomUUID(), amount, reason: 'Broken', restock: false } }),
        ship: async () => (await admin.call(api.admin.shipOrder, { params, body: { carrier: 'GLS' } })).error?.code,
        customerSees: async () => (await customer.call(api.orders.get, { params })).data.isToBeShipped,
      }
    }
    const toShip = async () => ({
      count: (await admin.call(api.admin.overview, {})).data.toShipCount,
      ids: (await admin.call(api.admin.orders, { query: { toShip: 'true' } })).data.items.map(({ id }) => id),
    })
    const [all, part, onItsWay] = [await paid(), await paid(), await paid()]
    other.stripe.refundRefusal = 'Your balance is too low.'
    await all.refund(all.total)
    await part.refund(part.total - 1)
    Object.assign(other.stripe, { refundRefusal: null, refundStatus: 'pending' })
    await onItsWay.refund(onItsWay.total)
    expect(await toShip()).toEqual({ count: 1, ids: [part.id] })
    expect([await all.customerSees(), await part.customerSees(), await onItsWay.customerSees()]).toEqual([false, true, false])
    expect([await all.ship(), await onItsWay.ship()]).toEqual(['order.wrong_status', 'order.wrong_status'])

    // A part is there again and the rest is still owed, which is together all of it.
    other.stripe.refundStatus = 'succeeded'
    await all.refund(1_000)
    expect(await all.ship()).toBe('order.wrong_status')
    expect(await part.ship()).toBeUndefined()
    expect(await toShip()).toEqual({ count: 0, ids: [] })
  })

  it('is found by the number and by the customer', async () => {
    const admin = await shop.admin()
    const customer = await shop.customer('Zoltán (Zoli)')
    const { order } = await shop.placeOrder(customer, [{ productId: (await shop.product()).id, quantity: 1 }])
    for (const search of [order.number, 'zoltán (', customer.email]) {
      expect((await admin.call(api.admin.orders, { query: { search } })).data.items.map((item) => item.id)).toEqual([order.id])
    }
    expect((await admin.call(api.admin.orders, { query: { search: order.number, status: 'paid' } })).data.totalCount).toBe(0)
  })
})

describe('the overview', () => {
  it('counts what was paid, minus what went back', async () => {
    await using other = await TestShop.open()
    const admin = await other.admin()
    const customer = await other.customer()
    const product = await other.product({ price: 5_000, stock: 6 })
    const { order, intentId } = await other.placeOrder(customer, [{ productId: product.id, quantity: 2 }])
    await other.pay(intentId)
    await other.placeOrder(customer, [{ productId: product.id, quantity: 1 }])
    await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: { refundId: crypto.randomUUID(), amount: 1_000, reason: 'Late', restock: false } })
    const { data } = await admin.call(api.admin.overview, {})
    expect(data).toMatchObject({ revenue: 9_990, orderCount: 1, toShipCount: 1, lowStock: [{ id: product.id, stock: 3 }] })
    expect(data.days).toHaveLength(30)
    expect(data.days.at(-1)).toMatchObject({ revenue: 9_990, orderCount: 1 })

    // The rest is on its way back, so nobody has to ship it any more.
    other.stripe.isDown = true
    await admin.call(api.admin.refundOrder, { params: { id: order.id }, body: { refundId: crypto.randomUUID(), amount: 9_990, reason: 'Late', restock: false } })
    expect((await admin.call(api.admin.overview, {})).data.toShipCount).toBe(0)
  })
})
