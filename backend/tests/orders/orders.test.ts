import { adminOrderDTO, api, MAX_AMOUNT, type CreateOrderDTO } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { OrderDocument } from '../../src/models/orders/order.document.ts'
import { toAdminOrderDTO, toOrderDTO } from '../../src/models/orders/order.mapper.ts'
import { ADDRESS, TestShop } from '../support/shop.ts'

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

describe('the terms of an order', () => {
  const publish = (slug: 'terms' | 'returns', text: string, baseVersion: number) => shop.services.policies.publish(slug, { text, baseVersion }, 'Admin')
  afterEach(() => shop.database.policyVersions.deleteMany({}))

  it('are the versions that the customer had on the page', async () => {
    await publish('terms', 'One', 0)
    await publish('terms', 'Two', 1)
    const customer = await shop.customer()
    const policies = { terms: 2, returns: null }
    const { data } = await customer.call(api.orders.create, checkout((await shop.product()).id, 1, 3_490, { policies }))
    expect(data.policies).toEqual(policies)
    await publish('terms', 'Three', 2)
    expect((await customer.call(api.orders.get, { params: { id: data.id } })).data.policies).toEqual(policies)
    expect((await (await shop.admin()).call(api.admin.order, { params: { id: data.id } })).data.policies).toEqual(policies)
  })

  it('that changed at the checkout stop the order, take nothing, and are accepted with the next try', async () => {
    await publish('terms', 'One', 0)
    const customer = await shop.customer()
    const product = await shop.product()
    const request = checkout(product.id, 1, 3_490, { policies: { terms: 1, returns: null } })
    await publish('terms', 'Two', 1)
    expect(await customer.call(api.orders.create, request)).toMatchObject({ status: 409, error: { code: 'order.policies_changed' } })
    expect(await shop.stockOf(product.id)).toBe(10)
    expect(await shop.database.orders.countDocuments({ 'customer.id': new ObjectId(customer.id) })).toBe(0)
    const again = { body: { ...request.body, policies: { terms: 2, returns: null } } }
    expect((await customer.call(api.orders.create, again)).data).toMatchObject({ status: 'pendingPayment', policies: { terms: 2, returns: null } })
  })

  it('that changed leave the older checkout of the customer open, so that it can still be paid', async () => {
    await publish('terms', 'One', 0)
    const customer = await shop.customer()
    const product = await shop.product()
    const first = await customer.call(api.orders.create, checkout(product.id, 1, 3_490, { policies: { terms: 1, returns: null } }))
    await publish('terms', 'Two', 1)
    const second = checkout(product.id, 2, 5_990, { policies: { terms: 1, returns: null } })
    expect((await customer.call(api.orders.create, second)).error?.code).toBe('order.policies_changed')
    expect((await customer.call(api.orders.get, { params: { id: first.data.id } })).data.status).toBe('pendingPayment')
    expect(await shop.stockOf(product.id)).toBe(9)
    // The first checkout still finds its order, although its terms are the old ones.
    const again = checkout(product.id, 1, 3_490, { checkoutId: (await shop.services.store.get(new ObjectId(first.data.id))).checkoutId, policies: { terms: 1, returns: null } })
    expect((await customer.call(api.orders.create, again)).data.id).toBe(first.data.id)
  })

  it('that change at the last moment, after the first look, also stop the order', async () => {
    await publish('terms', 'One', 0)
    const customer = await shop.customer()
    const product = await shop.product()
    shop.beforeTransaction(() => publish('terms', 'Two', 1))
    const { error } = await customer.call(api.orders.create, checkout(product.id, 1, 3_490, { policies: { terms: 1, returns: null } }))
    vi.restoreAllMocks()
    expect(error?.code).toBe('order.policies_changed')
    expect(await shop.stockOf(product.id)).toBe(10)
  })

  it.each([
    ['no version of a page with a text', { terms: null, returns: null }],
    ['a version that never existed', { terms: 9, returns: null }],
    ['a version of a page that is empty', { terms: 1, returns: 2 }],
    ['a version of a page that was never written', { terms: 1, returns: 1 }],
  ])('are refused when the request names %s', async (_, policies) => {
    await publish('terms', 'One', 0)
    if (policies.returns === 2) {
      await publish('returns', 'One', 0)
      await publish('returns', '', 1)
    }
    const { error } = await (await shop.customer()).call(api.orders.create, checkout((await shop.product()).id, 1, 3_490, { policies }))
    expect(error?.code).toBe('order.policies_changed')
  })

  it('are null when the page of the version before did not send any, or the version before stored the order', async () => {
    await publish('terms', 'One', 0)
    const { data } = await (await shop.customer()).call(api.orders.create, checkout((await shop.product()).id, 1, 3_490))
    expect(data.policies).toBeNull()
    const { policies, ...stored } = await shop.services.store.get(new ObjectId(data.id))
    expect([policies, toOrderDTO(stored).policies]).toEqual([null, null])
  })

  it('stay those of the first try when its answer was lost and the terms changed since', async () => {
    await publish('terms', 'One', 0)
    const customer = await shop.customer()
    const request = checkout((await shop.product()).id, 1, 3_490, { policies: { terms: 1, returns: null } })
    const first = await customer.call(api.orders.create, request)
    await publish('terms', 'Two', 1)
    for (const terms of [1, 2]) {
      const again = await customer.call(api.orders.create, { body: { ...request.body, policies: { terms, returns: null } } })
      expect(again.data).toMatchObject({ id: first.data.id, policies: { terms: 1, returns: null } })
    }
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

  it('does not begin when a part goes back and the bank took the rest (S2), and is found again after a late win', async () => {
    await using other = await TestShop.open()
    const [admin, customer] = [await other.admin(), await other.customer()]
    const { order, intentId } = await other.placeOrder(customer, [{ productId: (await other.product()).id, quantity: 1 }])
    await other.pay(intentId)
    const params = { id: order.id }
    const dispute = (status: string) => other.stripe.sendEvent(other.url, 'charge.dispute.updated', other.stripe.setDispute('dp_1', intentId, status))
    const state = async () => ({
      status: (await admin.call(api.admin.order, { params })).data.status,
      count: (await admin.call(api.admin.overview, {})).data.toShipCount,
      ids: (await admin.call(api.admin.orders, { query: { toShip: 'true' } })).data.items.map(({ id }) => id),
      customerSees: (await customer.call(api.orders.get, { params })).data.isToBeShipped,
    })
    const ship = () => admin.call(api.admin.shipOrder, { params, body: { carrier: 'GLS' } })
    other.stripe.refundStatus = 'pending'
    await admin.call(api.admin.refundOrder, { params, body: { refundId: crypto.randomUUID(), amount: 1_000, reason: 'Late', restock: false } })
    await dispute('lost')
    expect(await state()).toEqual({ status: 'paid', count: 0, ids: [], customerSees: false })
    expect((await ship()).error).toMatchObject({ code: 'order.wrong_status', message: 'The money of this order went back or is going back.' })

    await dispute('won')
    expect(await state()).toEqual({ status: 'paid', count: 1, ids: [order.id], customerSees: true })
    expect((await ship()).status).toBe(200)
  })

  it('waits while a customer withdraws, and goes on when an admin closes the request', async () => {
    await using other = await TestShop.open()
    const [admin, customer] = [await other.admin(), await other.customer()]
    const { order, intentId } = await other.placeOrder(customer, [{ productId: (await other.product()).id, quantity: 1 }])
    await other.pay(intentId)
    const params = { id: order.id }
    const toShip = async () => ({
      count: (await admin.call(api.admin.overview, {})).data.toShipCount,
      ids: (await admin.call(api.admin.orders, { query: { toShip: 'true' } })).data.items.map(({ id }) => id),
      customerSees: (await customer.call(api.orders.get, { params })).data.isToBeShipped,
    })
    const ship = () => admin.call(api.admin.shipOrder, { params, body: { carrier: 'GLS' } })
    const { data } = await customer.call(api.orders.withdraw, { params, body: { productIds: null } })
    expect(data).toMatchObject({ status: 'paid', isToBeShipped: false })
    expect(await toShip()).toEqual({ count: 0, ids: [], customerSees: false })
    expect((await ship()).error).toMatchObject({
      code: 'order.wrong_status', message: 'The customer withdrew from this order. Pay it back or close the request first.',
    })

    await admin.call(api.admin.closeWithdrawal, { params, body: { statedAt: data.withdrawal?.statedAt ?? '' } })
    expect(await toShip()).toEqual({ count: 1, ids: [order.id], customerSees: true })
    expect((await ship()).data.status).toBe('shipped')
  })

  it('and the loss of the money at the same moment leave one of two results: never shipped after the loss', async () => {
    const admin = await shop.admin()
    for (let i = 0; i < 5; i++) {
      const { order, intentId } = await shop.placeOrder(await shop.customer(), [{ productId: (await shop.product()).id, quantity: 1 }])
      await shop.pay(intentId)
      const [shipped] = await Promise.all([
        admin.call(api.admin.shipOrder, { params: { id: order.id }, body: { carrier: 'GLS' } }),
        shop.stripe.sendEvent(shop.url, 'charge.dispute.closed', shop.stripe.setDispute(`dp_${order.id}`, intentId, 'lost')),
      ])
      const { status, shipment, events } = await shop.services.store.get(new ObjectId(order.id))
      const types = events.map(({ type }) => type)
      expect(status).toBe('refunded')
      expect(shipment !== null).toBe(shipped.status === 200)
      if (shipment) expect(types.indexOf('shipped')).toBeLessThan(types.indexOf('disputeClosed'))
    }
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

describe('what is shown of the money of an order', () => {
  const NOTHING = { paid: 0, paidOutside: 0, pending: 0, owed: 0, reversed: 0, isWaitingForBank: false }
  const at = new Date('2026-12-01T10:00:00.000Z')
  const refundWith = (more: Partial<OrderDocument['refunds'][number]>) =>
    ({ id: 'r1', stripeRefundId: 're_1', amount: 1_000, status: 'succeeded' as const, reason: 'Broken', createdAt: at, ...more })
  const disputeWith = (status: string, more: Partial<OrderDocument['disputes'][number]> = {}) => ({
    id: 'dp_1', isOpen: ['warning_needs_response', 'needs_response'].includes(status), status, amount: 3_490, currency: 'eur', dueBy: null, isRefundable: false, ...more,
  })
  /** An order of 3,490 that is stored like this. */
  const show = async (parts: Partial<OrderDocument>) => {
    const { order } = await shop.placeOrder(await shop.customer(), [{ productId: (await shop.product()).id, quantity: 1 }])
    const stored = { ...await shop.services.store.get(new ObjectId(order.id)), totals: { items: 2_500, shipping: 990, tax: 0, total: 3_490 }, ...parts }
    return { admin: toAdminOrderDTO(stored), customer: toOrderDTO(stored) }
  }

  it.each<[string, Partial<OrderDocument>, Partial<typeof NOTHING>, number]>([
    ['nothing went back', {}, {}, 3_490],
    ['a refund is on its way', { refundedAmount: 1_000, refunds: [refundWith({ status: 'pending' })] }, { pending: 1_000 }, 2_490],
    ['a refund arrived', { refundedAmount: 1_000, refunds: [refundWith({})] }, { paid: 1_000 }, 2_490],
    ['a refund failed', { owedAmount: 1_000, refunds: [refundWith({ status: 'failed' })] }, { owed: 1_000 }, 3_490],
    ['one was paid another way', { refundedAmount: 1_500, refunds: [refundWith({}), refundWith({ id: 'r2', amount: 500, isOutsideStripe: true })] }, { paid: 1_500, paidOutside: 500 }, 1_990],
    ['a chargeback is open', { disputes: [disputeWith('needs_response')] }, {}, 0],
    ['money is owed during a chargeback', { owedAmount: 1_000, disputes: [disputeWith('needs_response')] }, { owed: 1_000, isWaitingForBank: true }, 0],
    ['money is owed during an inquiry', { owedAmount: 1_000, disputes: [disputeWith('warning_needs_response', { isRefundable: true })] }, { owed: 1_000 }, 3_490],
    ['the bank took a part', { owedAmount: 3_000, lostAmount: 1_000, disputes: [disputeWith('lost', { amount: 1_000 })] }, { owed: 2_490, reversed: 1_000 }, 2_490],
    ['the bank took all', { status: 'refunded', owedAmount: 1_000, lostAmount: 3_490, disputes: [disputeWith('lost')] }, { reversed: 3_490 }, 0],
  ])('when %s', async (_, parts, moneyBack, refundable) => {
    const { admin, customer } = await show(parts)
    expect(customer.moneyBack).toEqual({ ...NOTHING, ...moneyBack })
    expect(admin).toMatchObject({ moneyBack: { ...NOTHING, ...moneyBack }, refundable })
  })

  it.each([
    ['warning_needs_response', 'inquiry', true], ['needs_response', 'open', true], ['won', 'won', false], ['lost', 'lost', false], ['prevented', 'lost', false],
    ['warning_closed', 'closed', false],
  ])('and of a dispute with the status %s', async (status, state, isOpen) => {
    const { admin } = await show({ disputes: [disputeWith(status, { currency: 'huf', dueBy: at })] })
    expect(admin.isDisputed).toBe(isOpen)
    expect(admin.disputes).toEqual([{ id: 'dp_1', state, amount: 3_490, currency: 'huf', dueBy: at.toISOString(), isRefundable: false }])
  })

  it('and of an order that the version before stored', async () => {
    const { lostAmount, ...old } = await shop.services.store.get(new ObjectId((await show({})).admin.id))
    expect(lostAmount).toBe(0)
    const dto = toAdminOrderDTO({ ...old, refundedAmount: 1_000, refunds: [refundWith({})], disputes: [{ id: 'dp_1', isOpen: true }, { id: 'dp_2', isOpen: false }] })
    const unknown = { amount: null, currency: null, dueBy: null, isRefundable: false }
    expect(dto).toMatchObject({
      refundable: 0, isDisputed: true, moneyBack: { ...NOTHING, paid: 1_000 }, refunds: [{ isOutsideStripe: false, isSucceededAtStripe: false }],
      disputes: [{ id: 'dp_1', state: 'open', ...unknown }, { id: 'dp_2', state: 'closed', ...unknown }],
    })
    // The answer is what the description promises.
    expect(adminOrderDTO.safeParse(dto).error).toBeUndefined()
  })
})

describe('the overview', () => {
  it('names the pages that customers cannot read', async () => {
    const admin = await shop.admin()
    const emptyPages = async () => (await admin.call(api.admin.overview, {})).data.emptyPages
    expect(await emptyPages()).toEqual(['contact', 'terms', 'returns', 'privacy'])
    await shop.services.policies.publish('terms', { text: 'Terms', baseVersion: 0 }, 'Admin')
    expect(await emptyPages()).toEqual(['contact', 'returns', 'privacy'])
    await shop.database.policyVersions.deleteMany({})
  })

  it('counts an order that the version before made without lostAmount', async () => {
    await using other = await TestShop.open()
    const admin = await other.admin()
    const { order, intentId } = await other.placeOrder(await other.customer(), [{ productId: (await other.product()).id, quantity: 1 }])
    await other.pay(intentId)
    const change = (values: Partial<OrderDocument>) =>
      other.database.orders.updateOne({ _id: new ObjectId(order.id) }, { $set: values, $unset: { lostAmount: 1 } })
    const counts = async () => {
      const { revenue, toShipCount, owedRefundCount } = (await admin.call(api.admin.overview, {})).data
      return { revenue, toShipCount, owedRefundCount }
    }
    await change({ owedAmount: 1_000 })
    expect(await counts()).toEqual({ revenue: order.totals.total, toShipCount: 1, owedRefundCount: 1 })
    await change({ owedAmount: 0, refundedAmount: 1_000 })
    expect(await counts()).toEqual({ revenue: order.totals.total - 1_000, toShipCount: 1, owedRefundCount: 0 })
  })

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
