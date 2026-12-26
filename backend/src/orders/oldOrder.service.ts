import type { Document, ObjectId } from 'mongodb'
import type { Config } from '../config.ts'
import type { Database } from '../database/database.ts'
import type { OrderDocument } from '../database/documents.ts'
import type { Logger } from '../log.ts'
import { isToBeShipped, type OrderStore } from './order.store.ts'

/** Stands where the DTO of an address promises a text that is not empty. */
const REMOVED = 'Removed'
/** Small, because MongoDB forgets a query when the next batch is not fetched within ten minutes. */
const BATCH = 100

/** Orders keep their data for full calendar years after the year they were made in. An order from before this moment is too old. */
export const startOfKeptYears = (now: Date, years: number): Date => new Date(Date.UTC(now.getUTCFullYear() - years, 0, 1))

/** The ids of old orders whose personal data is still there, although their customer has no account any more. */
export const oldOrdersWithoutAccount = (createdBefore: Date): Document[] => [
  { $match: { createdAt: { $lt: createdBefore }, personalDataRemovedAt: null } },
  { $lookup: { from: 'users', localField: 'customer.id', foreignField: '_id', pipeline: [{ $project: { _id: 1 } }], as: 'accounts' } },
  { $match: { accounts: { $size: 0 } } },
  { $project: { _id: 1 } },
]

/** While something is open, somebody may still have to write to the customer or to answer their bank. */
const isSettled = (order: OrderDocument): boolean =>
  order.status !== 'pendingPayment' && !isToBeShipped(order) && order.owedAmount === 0
  && order.refunds.every(({ status }) => status !== 'pending') && order.disputes.every(({ isOpen }) => !isOpen)

/**
 * Takes the personal data out of old orders of deleted accounts. What the books need stays: the number, the products, all amounts, the
 * dates, the country, the id of the payment, and what admins did.
 */
export class OldOrderService {
  private readonly database: Database
  private readonly config: Config
  private readonly store: OrderStore
  private readonly log: Logger

  constructor(services: { database: Database; config: Config; store: OrderStore; log: Logger }) {
    this.database = services.database
    this.config = services.config
    this.store = services.store
    this.log = services.log
  }

  /** Every order is a step of its own, so a run that stops in the middle leaves the rest to the next one. */
  async removePersonalData(): Promise<void> {
    const createdBefore = startOfKeptYears(new Date(), this.config.shop.keepOrderDataYears)
    const orders = this.database.orders.aggregate<{ _id: ObjectId }>(oldOrdersWithoutAccount(createdBefore), { batchSize: BATCH })
    let orderCount = 0
    for await (const { _id } of orders) {
      try {
        const { personalDataRemovedAt } = await this.removeFrom(_id)
        if (personalDataRemovedAt) orderCount++
      } catch (error) {
        this.log.error({ err: error, orderId: _id }, 'The personal data of an old order could not be removed. It is tried again')
      }
    }
    if (orderCount > 0) this.log.info({ orderCount, createdBefore }, 'The personal data of old orders was removed')
  }

  /** Looks at the order again, because a refund can start at the same moment. The account is not looked up again: a deleted one never comes back. */
  private removeFrom(id: ObjectId): Promise<OrderDocument> {
    return this.store.change(id, (order) => {
      if (order.personalDataRemovedAt || !isSettled(order)) return false
      clearPersonalData(order)
      order.personalDataRemovedAt = new Date()
    })
  }
}

function clearPersonalData(order: OrderDocument): void {
  // The id stays: it is in a unique index, and no other account ever gets it.
  order.customer = { id: order.customer.id, name: REMOVED, email: '' }
  order.shippingAddress = { name: REMOVED, line1: REMOVED, line2: '', postalCode: REMOVED, city: REMOVED, state: '', country: order.shippingAddress.country }
  // Whoever knows the rest of the order could find the address by trying.
  order.checkoutHash = ''
  order.paidWith = null
  if (order.shipment) order.shipment.trackingNumber = ''
  for (const refund of order.refunds) refund.reason = ''
  for (const event of order.events) {
    event.note = ''
    // Everything else is done by admins, whose names stay.
    if (event.type === 'created' || event.type === 'cancelled') event.by = null
  }
}
