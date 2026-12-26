import type { OrderEventType } from '@webshop/shared'
import type { ClientSession, Filter, ObjectId } from 'mongodb'
import type { Database } from '../database/database.ts'
import type { OrderDocument, OrderLine } from '../database/documents.ts'
import { Errors } from '../errors.ts'
import { HAS_REST, KEEPS_MONEY, keepsMoney } from './orderMoney.ts'

/** What an admin has to look after. The overview counts these orders, and the list of orders can show only them. */
export const HAS_OPEN_DISPUTE: Filter<OrderDocument> = { 'disputes.isOpen': true }
/** The first condition finds the index. The second leaves out what the bank took meanwhile, as `owedOf` does. */
export const HAS_OWED_REFUND: Filter<OrderDocument> = { owedAmount: { $gt: 0 }, $expr: HAS_REST }
/**
 * The status can still be paid when the goods are back in the stock, or when the whole amount went back, is on its way, is owed or was
 * taken by the bank, each of them for a part or for all. Such an order must not be shipped. `isToBeShipped` is the same rule for an order that
 * is loaded: change both together.
 */
export const HAS_TO_BE_SHIPPED: Filter<OrderDocument> = { status: 'paid', isRestocked: false, $expr: KEEPS_MONEY }
export const isToBeShipped = (order: OrderDocument): boolean => order.status === 'paid' && !order.isRestocked && keepsMoney(order)

/** Orders without real money: paid with test keys, or from the demo data, which alone is paid without a payment. `isTestOrder` is the same rule. */
export const IS_TEST_ORDER: Filter<OrderDocument> = { $or: [{ isLive: false }, { isLive: { $ne: true }, paymentIntentId: null, paidAt: { $ne: null } }] }
export const isTestOrder = ({ isLive, paymentIntentId, paidAt }: Pick<OrderDocument, 'isLive' | 'paymentIntentId' | 'paidAt'>): boolean =>
  isLive === false || (isLive !== true && paymentIntentId === null && paidAt !== null)

/** Loads orders and changes them. Every change of an order after it was made goes through `change`. */
export class OrderStore {
  private readonly database: Database

  constructor(database: Database) {
    this.database = database
  }

  async get(id: ObjectId): Promise<OrderDocument> {
    const order = await this.database.orders.findOne({ _id: id })
    if (!order) throw Errors.orderNotFound()
    return order
  }

  /** The order of somebody else does not exist for a customer. */
  async getOwn(id: ObjectId, customerId: ObjectId): Promise<OrderDocument> {
    const order = await this.database.orders.findOne({ _id: id, 'customer.id': customerId })
    if (!order) throw Errors.orderNotFound()
    return order
  }

  /**
   * Reads the order, lets `edit` change the object, and writes it back, all in one transaction. When somebody else changes the order
   * in between, the database refuses the write and everything starts again with the new state. So `edit` can check the status and
   * rely on it. When it returns false, nothing is written.
   */
  change(id: ObjectId, edit: (order: OrderDocument, session: ClientSession) => Promise<void | false> | void | false): Promise<OrderDocument> {
    return this.database.transaction(async (session) => {
      const order = await this.database.orders.findOne({ _id: id }, { session })
      if (!order) throw Errors.orderNotFound()
      if ((await edit(order, session)) === false) return order
      order.updatedAt = new Date()
      await this.database.orders.replaceOne({ _id: id }, order, { session })
      return order
    })
  }

  /** Takes the goods of an order from the stock, or throws when there are not enough. */
  async takeStock(lines: OrderLine[], session: ClientSession): Promise<void> {
    for (const line of lines) {
      const { modifiedCount } = await this.database.products.updateOne(
        { _id: line.productId, isActive: true, stock: { $gte: line.quantity } }, { $inc: { stock: -line.quantity } }, { session },
      )
      if (modifiedCount === 0) throw Errors.insufficientStock(line.name)
    }
  }

  async returnStock(lines: OrderLine[], session: ClientSession): Promise<void> {
    for (const line of lines) {
      await this.database.products.updateOne({ _id: line.productId }, { $inc: { stock: line.quantity } }, { session })
    }
  }
}

export const addEvent = (order: OrderDocument, type: OrderEventType, by: string | null = null, note = ''): void => {
  order.events.push({ type, at: new Date(), by, note })
}
