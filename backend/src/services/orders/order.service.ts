import { createHash } from 'node:crypto'
import {
  calculateTotals, MAX_AMOUNT, ORDER_POLICY_SLUGS, type AdminOrderSummaryDTO, type CartItemDTO, type CreateOrderDTO, type OrderPoliciesDTO,
  type OrderSummaryDTO, type PageDTO, type QueryAdminOrdersDTO, type QueryOrdersDTO, type QuoteDTO, type ShipOrderDTO,
} from '@webshop/shared'
import { ObjectId, type ClientSession, type Filter } from 'mongodb'
import type { Database } from '../../database/database.ts'
import { findPage } from '../../database/findPage.ts'
import { containsText } from '../../database/search.ts'
import { AppError, Errors } from '../../errors.ts'
import type { Logger } from '../../log.ts'
import type { ProductDocument } from '../../models/catalog/product.document.ts'
import type { OrderDocument, OrderLine } from '../../models/orders/order.document.ts'
import { toAdminOrderSummaryDTO, toOrderSummaryDTO } from '../../models/orders/order.mapper.ts'
import type { ShopSettings } from '../../settings/shop.ts'
import type { SignedInUser } from '../accounts/session.service.ts'
import type { UserService } from '../accounts/user.service.ts'
import type { RateLimiter } from '../limits/rateLimiter.ts'
import type { MailService } from '../mail/mail.service.ts'
import type { MailTemplates } from '../mail/templates.ts'
import { keepsMoney } from '../payments/orderMoney.ts'
import { MAX_FAILED_TRIES, type PaymentService } from '../payments/payment.service.ts'
import type { PolicyService } from '../policies/policy.service.ts'
import {
  addEvent, countedOrders, HAS_OPEN_DISPUTE, HAS_OWED_REFUND, HAS_TO_BE_SHIPPED, HAS_WITHDRAWAL_TO_PAY_BACK, isToBeShipped, type OrderStore,
} from './order.store.ts'

const FIRST_NUMBER = 100_000
/** Together with the window, it decides how long the goods may be held at most: see SHOP_RESERVATION_MINUTES in `settings/shop.ts`. */
const MAX_UNPAID = 10
const UNPAID_WINDOW = 24 * 60 * 60_000

/**
 * The orders of the last 24 hours that this customer let go, or that ended after too many failed tries to pay. Not those that the shop or Stripe
 * ended for another reason, and not those whose money came too late and went back.
 */
export const givenUpOrdersOf = (customerId: ObjectId): Filter<OrderDocument> => ({
  'customer.id': customerId,
  createdAt: { $gte: new Date(Date.now() - UNPAID_WINDOW) },
  status: 'cancelled',
  $or: [{ cancelReason: { $ne: 'shop' } }, { [`failedChargeIds.${MAX_FAILED_TRIES - 1}`]: { $exists: true } }],
  refunds: { $size: 0 },
})

/** Carts, orders and the way of the parcel. Money is in `PaymentService` and `RefundService`. */
export class OrderService {
  private readonly database: Database
  private readonly shop: ShopSettings
  private readonly store: OrderStore
  private readonly payments: PaymentService
  private readonly policies: PolicyService
  private readonly users: UserService
  private readonly mails: MailService
  private readonly templates: MailTemplates
  private readonly limiter: RateLimiter
  private readonly isLive: boolean
  private readonly log: Logger

  constructor(services: {
    database: Database
    shop: ShopSettings
    store: OrderStore
    payments: PaymentService
    policies: PolicyService
    users: UserService
    mails: MailService
    templates: MailTemplates
    limiter: RateLimiter
    /** The shop runs with live keys. */
    isLive: boolean
    log: Logger
  }) {
    this.database = services.database
    this.shop = services.shop
    this.store = services.store
    this.payments = services.payments
    this.policies = services.policies
    this.users = services.users
    this.mails = services.mails
    this.templates = services.templates
    this.limiter = services.limiter
    this.isLive = services.isLive
    this.log = services.log
  }

  /** What the cart costs now. The browser only knows which products are in it and how many. */
  async quote(items: CartItemDTO[]): Promise<QuoteDTO> {
    const products = await this.findProducts(items)
    const lines = items.flatMap((item) => {
      const product = products.get(item.productId)
      if (!product) return []
      return [{ ...toLine(product, item.quantity), productId: item.productId, imageId: product.imageIds[0]?.toHexString() ?? null, available: product.stock }]
    })
    const missingProductIds = items.map((item) => item.productId).filter((id) => !products.has(id))
    const totals = calculateTotals(lines, this.shop)
    const hasEverything = lines.length > 0 && missingProductIds.length === 0 && lines.every((line) => line.quantity <= line.available)
    return { lines, missingProductIds, totals, canOrder: hasEverything && totals.total <= MAX_AMOUNT }
  }

  /** Places an order and takes its goods from the stock, both or neither. */
  async create(customer: SignedInUser, input: CreateOrderDTO): Promise<OrderDocument> {
    await this.limiter.check('order', customer.id.toHexString())
    if (!this.shop.countries.includes(input.shippingAddress.country)) throw Errors.countryNotServed()

    const checkoutHash = hashCheckout(input)
    const existing = await this.findCheckout(customer, input.checkoutId, checkoutHash)
    if (existing) return existing
    // Before `place` closes the older checkout: somebody who is refused because of new terms can still pay for that one.
    await this.checkPolicies(input.policies)
    return this.place(customer, input, checkoutHash)
  }

  queryOwn(customer: SignedInUser, input: QueryOrdersDTO): Promise<PageDTO<OrderSummaryDTO>> {
    return findPage(this.database.orders, { 'customer.id': customer.id }, { createdAt: -1, _id: -1 }, input, toOrderSummaryDTO)
  }

  query(input: QueryAdminOrdersDTO): Promise<PageDTO<AdminOrderSummaryDTO>> {
    const conditions: Filter<OrderDocument>[] = []
    if (input.status) conditions.push({ status: input.status })
    if (input.needsAttention) conditions.push({ $or: [HAS_OPEN_DISPUTE, HAS_OWED_REFUND, HAS_WITHDRAWAL_TO_PAY_BACK] })
    if (input.toShip) conditions.push(HAS_TO_BE_SHIPPED)
    // So these two show what the overview counts.
    if (input.needsAttention || input.toShip) conditions.push(countedOrders(this.isLive))
    if (input.search) {
      const text = containsText(input.search)
      conditions.push({ $or: [{ number: input.search }, { 'customer.name': text }, { 'customer.email': text }] })
    }
    return findPage(this.database.orders, conditions.length ? { $and: conditions } : {}, { createdAt: -1, _id: -1 }, input, toAdminOrderSummaryDTO)
  }

  async cancel(customer: SignedInUser, orderId: ObjectId): Promise<OrderDocument> {
    await this.limiter.check('payment', customer.id.toHexString())
    const before = await this.store.getOwn(orderId, customer.id)
    if (before.status === 'cancelled') return before
    if (before.status !== 'pendingPayment') throw Errors.orderWrongStatus()
    const order = await this.payments.closeUnpaid(orderId, 'customer', { by: customer.name })
    if (order.status === 'pendingPayment') throw Errors.paymentInProgress()
    if (order.status !== 'cancelled') throw Errors.orderWrongStatus('The order was paid in the meantime.')
    return order
  }

  ship(orderId: ObjectId, input: ShipOrderDTO, by: string): Promise<OrderDocument> {
    return this.store.change(orderId, async (order, session) => {
      if (order.status !== 'paid') throw Errors.orderWrongStatus()
      if (order.isRestocked) throw Errors.orderWrongStatus('The goods of this order are back in the stock.')
      if (!keepsMoney(order)) throw Errors.orderWrongStatus('The money of this order went back or is going back.')
      if (!isToBeShipped(order)) throw Errors.orderWrongStatus('The customer withdrew from this order. Pay it back or close the request first.')
      order.status = 'shipped'
      order.shipment = { ...input, shippedAt: new Date() }
      addEvent(order, 'shipped', by, [input.carrier, input.trackingNumber].filter(Boolean).join(' '))
      await this.mails.queue(order.customer.email, this.templates.orderShipped(order), session)
    })
  }

  deliver(orderId: ObjectId, by: string): Promise<OrderDocument> {
    return this.store.change(orderId, (order) => {
      if (order.status !== 'shipped') throw Errors.orderWrongStatus()
      order.status = 'delivered'
      order.deliveredAt = new Date()
      addEvent(order, 'delivered', by)
    })
  }

  /**
   * A customer has one unpaid order at a time. Otherwise the goods of a checkout that was given up would be missing from the next
   * one, and one person could reserve the whole stock.
   */
  private async place(customer: SignedInUser, input: CreateOrderDTO, checkoutHash: string): Promise<OrderDocument> {
    // Otherwise a free account could hold the goods for ever, with a new order before each one ends. This comes before the older
    // checkout is closed, so that somebody who is refused can still pay for it.
    const givenUp = await this.database.orders.countDocuments(givenUpOrdersOf(customer.id), { limit: MAX_UNPAID })
    if (givenUp === MAX_UNPAID) throw Errors.tooManyUnpaid()

    const stillOpen = await this.closeOlderCheckouts(customer, input.checkoutId)
    // A number is lost when the order fails. That is better than making all orders wait for each other.
    const number = await this.nextNumber()
    const order = await this.database.transaction(async (session) => {
      await this.users.lock(customer.id, session)
      // The same checkout was sent twice at the same moment, and the other request was faster.
      const winner = await this.findCheckout(customer, input.checkoutId, checkoutHash, session)
      if (winner) return winner
      const newer = await this.database.orders.countDocuments(
        { 'customer.id': customer.id, status: 'pendingPayment', _id: { $nin: stillOpen } }, { limit: 1, session },
      )
      return newer > 0 ? null : this.insert(customer, input, checkoutHash, number, session)
    })
    // Another checkout of this customer was faster. It has to be closed first, which cannot happen inside the transaction.
    return order ?? this.place(customer, input, checkoutHash)
  }

  private async insert(customer: SignedInUser, input: CreateOrderDTO, checkoutHash: string, number: string, session: ClientSession): Promise<OrderDocument> {
    const products = await this.findProducts(input.items, session)
    const lines = input.items.map((item) => {
      const product = products.get(item.productId)
      if (!product) throw Errors.productNotAvailable()
      return toLine(product, item.quantity)
    })
    const totals = calculateTotals(lines, this.shop)
    if (totals.total !== input.expectedTotal) throw Errors.totalChanged()
    // Once more, because the terms can have changed since the look in `create`.
    await this.checkPolicies(input.policies, session)

    await this.store.takeStock(lines, session)
    const now = new Date()
    const order: OrderDocument = {
      _id: new ObjectId(),
      number,
      status: 'pendingPayment',
      customer: { id: customer.id, name: customer.name, email: customer.email },
      checkoutId: input.checkoutId,
      checkoutHash,
      lines,
      shippingAddress: input.shippingAddress,
      policies: input.policies ?? null,
      currency: this.shop.currency,
      totals,
      taxPercent: this.shop.taxPercent,
      reservedUntil: new Date(now.getTime() + this.shop.reservationMinutes * 60_000),
      paymentIntentId: null,
      isLive: null,
      isPaymentProcessing: false,
      paymentError: null,
      failedChargeIds: [],
      paidAt: null,
      paidWith: null,
      shipment: null,
      deliveredAt: null,
      cancelledAt: null,
      cancelReason: null,
      refunds: [],
      refundedAmount: 0,
      owedAmount: 0,
      lostAmount: 0,
      isRestocked: false,
      disputes: [],
      withdrawals: [],
      events: [],
      personalDataRemovedAt: null,
      createdAt: now,
      updatedAt: now,
    }
    addEvent(order, 'created', customer.name)
    await this.database.orders.insertOne(order, { session })
    return order
  }

  /**
   * So the versions on an order are those that its customer had in front of them, and nobody can order under terms that are no longer valid.
   * A page of the version before sends none, and its order says so.
   */
  private async checkPolicies(seen: OrderPoliciesDTO | undefined, session?: ClientSession): Promise<void> {
    if (!seen) return
    const current = await this.policies.currentForOrder(session)
    if (ORDER_POLICY_SLUGS.some((slug) => seen[slug] !== current[slug])) throw Errors.policiesChanged()
  }

  /** Returns the orders that stay open although they are not paid. None of them is a reason to refuse a new one. */
  private async closeOlderCheckouts(customer: SignedInUser, checkoutId: string): Promise<ObjectId[]> {
    const filter = { 'customer.id': customer.id, status: 'pendingPayment', checkoutId: { $ne: checkoutId } } as const
    const older = await this.database.orders.find(filter, { projection: { _id: 1 } }).toArray()
    const stillOpen: ObjectId[] = []
    for (const { _id } of older) {
      try {
        const { status } = await this.payments.closeUnpaid(_id, 'newCheckout')
        // The customer has paid, and the bank is working on it.
        if (status === 'pendingPayment') stillOpen.push(_id)
      } catch (error) {
        if (!(error instanceof AppError)) throw error
        // Stripe does not answer. The old order ends when its time is over.
        this.log.warn({ err: error, orderId: _id }, 'An older checkout could not be closed')
        stillOpen.push(_id)
      }
    }
    return stillOpen
  }

  private async findCheckout(customer: SignedInUser, checkoutId: string, checkoutHash: string, session?: ClientSession): Promise<OrderDocument | null> {
    const order = await this.database.orders.findOne({ 'customer.id': customer.id, checkoutId }, session ? { session } : {})
    if (order && order.checkoutHash !== checkoutHash) throw Errors.checkoutReused()
    return order
  }

  private async nextNumber(): Promise<string> {
    const counter = await this.database.counters.findOneAndUpdate({ _id: 'orders' }, { $inc: { value: 1 } }, { upsert: true, returnDocument: 'after' })
    return String(FIRST_NUMBER + (counter?.value ?? 0))
  }

  private async findProducts(items: CartItemDTO[], session?: ClientSession): Promise<Map<string, ProductDocument>> {
    const ids = items.map((item) => new ObjectId(item.productId))
    const products = await this.database.products.find({ _id: { $in: ids }, isActive: true }, session ? { session } : {}).toArray()
    return new Map(products.map((product) => [product._id.toHexString(), product]))
  }
}

const toLine = (product: ProductDocument, quantity: number): OrderLine => ({
  productId: product._id, slug: product.slug, name: product.name, imageId: product.imageIds[0] ?? null, unitPrice: product.price, quantity,
})

/**
 * The same for the same order, in whatever order its items are. Without the policies: when the answer of the first try was lost and the terms
 * have changed since, the second try still has to find its order.
 */
const hashCheckout = ({ items, shippingAddress, expectedTotal }: CreateOrderDTO): string => {
  const sorted = items.map((item) => `${item.productId}:${item.quantity}`).sort()
  const address = Object.entries(shippingAddress).sort(([a], [b]) => (a < b ? -1 : 1))
  return createHash('sha256').update(JSON.stringify([sorted, address, expectedTotal])).digest('base64url')
}
