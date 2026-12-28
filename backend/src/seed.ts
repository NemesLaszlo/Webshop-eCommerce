import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { calculateTotals, toSlug } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import { DEMO_PAGES } from '../seed/pages.ts'
import { DEMO_PRODUCTS } from '../seed/products.ts'
import type { Database } from './database/database.ts'
import type { UserDocument } from './models/accounts/user.document.ts'
import type { OrderDocument } from './models/orders/order.document.ts'
import { DEMO_PASSWORD, DEMO_PEOPLE } from './services/accounts/demoAccounts.ts'
import { hashPassword } from './services/accounts/password.ts'
import type { SignedInUser } from './services/accounts/session.service.ts'
import type { Services } from './services.ts'
import type { ShopSettings } from './settings/shop.ts'

/** Fills an empty shop with products, two accounts, a few old orders and the pages that admins write. It refuses a shop that has something in it. */
export async function seed(database: Database, services: Services, shop: ShopSettings): Promise<void> {
  if ((await database.products.countDocuments({}, { limit: 1 })) || (await database.users.countDocuments({}, { limit: 1 }))) {
    throw new Error('The shop is not empty. Demo data is only for a new database.')
  }
  const passwordHash = await hashPassword(DEMO_PASSWORD)
  const users = DEMO_PEOPLE.map((person): UserDocument => ({ ...person, _id: new ObjectId(), passwordHash, isBlocked: false, lockCount: 0, createdAt: new Date() }))
  await database.users.insertMany(users)
  const anna = users[1]
  if (!anna) throw new Error('There is no demo customer')
  const customer: SignedInUser = { ...anna, id: anna._id }
  await services.policies.addDemo(DEMO_PAGES)

  // From the last to the first, so that the first one is the newest.
  for (const { image, soldTo, ...product } of DEMO_PRODUCTS.toReversed()) {
    const { id: imageId } = await services.images.add(await readFile(join(import.meta.dirname, '../seed/images', image)))
    const { id } = await services.products.create({ ...product, slug: toSlug(product.name), imageIds: [imageId], isActive: true })
    if (!soldTo) continue
    const order = createOldOrder(shop, customer, { id, imageId, ...product }, await database.orders.countDocuments())
    await database.orders.insertOne(order)
    await services.reviews.save(new ObjectId(id), customer, soldTo)
  }
}

/** An order that was delivered some days ago. It has no payment at Stripe, so it cannot be refunded. */
function createOldOrder(
  shop: ShopSettings, customer: SignedInUser, product: { id: string; imageId: string; name: string; price: number }, index: number,
): OrderDocument {
  const at = (day: number) => new Date(Date.now() - (24 - index * 4 - day) * 24 * 60 * 60_000)
  const lines = [{
    productId: new ObjectId(product.id), slug: toSlug(product.name), name: product.name, imageId: new ObjectId(product.imageId), unitPrice: product.price,
    quantity: 1 + (index % 2),
  }]
  return {
    _id: new ObjectId(),
    number: String(99_000 + index),
    status: 'delivered',
    customer: { id: customer.id, name: customer.name, email: customer.email },
    checkoutId: randomUUID(),
    checkoutHash: '',
    lines,
    shippingAddress: { name: customer.name, line1: 'Fő utca 1.', line2: '', postalCode: '1011', city: 'Budapest', state: '', country: 'HU' },
    policies: null,
    currency: shop.currency,
    totals: calculateTotals(lines, shop),
    taxPercent: shop.taxPercent,
    reservedUntil: null,
    paymentIntentId: null,
    isLive: null,
    isPaymentProcessing: false,
    paymentError: null,
    failedChargeIds: [],
    paidAt: at(0),
    paidWith: null,
    shipment: { carrier: 'GLS', trackingNumber: `DEMO${index}`, shippedAt: at(1) },
    deliveredAt: at(3),
    cancelledAt: null,
    cancelReason: null,
    refunds: [],
    refundedAmount: 0,
    owedAmount: 0,
    lostAmount: 0,
    isRestocked: false,
    disputes: [],
    withdrawals: [],
    events: [
      { type: 'created', at: at(0), by: customer.name, note: '' },
      { type: 'paid', at: at(0), by: null, note: '' },
      { type: 'shipped', at: at(1), by: 'Demo Admin', note: `GLS DEMO${index}` },
      { type: 'delivered', at: at(3), by: 'Demo Admin', note: '' },
    ],
    personalDataRemovedAt: null,
    createdAt: at(0),
    updatedAt: at(3),
  }
}
