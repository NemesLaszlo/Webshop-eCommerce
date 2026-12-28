import type { OrderEventType } from '@webshop/shared'
import type { Document, ObjectId } from 'mongodb'
import type { Database } from '../../database/database.ts'
import type { Logger } from '../../log.ts'
import type { OrderDocument } from '../../models/orders/order.document.ts'
import type { ShopSettings } from '../../settings/shop.ts'
import { owedOf } from '../payments/orderMoney.ts'
import { SHOP_REASONS } from '../payments/refund.service.ts'
import { hasWithdrawalToPayBack, isToBeShipped, type OrderStore } from './order.store.ts'

/** Stands where the DTO of an address promises a text that is not empty. */
const REMOVED = 'Removed'
/**
 * The events whose note is always from the shop, or a fixed word or an answer of Stripe about ids and amounts. Every other note is removed, also that of a
 * type that is new. `paymentFailed` is not here: its text answers what the customer typed into the payment form, and could repeat it.
 */
const HARMLESS_NOTES: readonly OrderEventType[] = ['cancelled', 'refundFailed', 'disputeOpened', 'disputeClosed']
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

/** While something is open, a withdrawal that is not decided too, somebody may still have to write to the customer or to answer their bank. */
const isSettled = (order: OrderDocument): boolean =>
  order.status !== 'pendingPayment' && !isToBeShipped(order) && owedOf(order) === 0
  && order.refunds.every(({ status }) => status !== 'pending') && order.disputes.every(({ isOpen }) => !isOpen) && !hasWithdrawalToPayBack(order)

/**
 * Takes the personal data out of old orders of deleted accounts. What the books need stays: the number, the products, all amounts, the
 * dates, the country, the id of the payment, what admins did, and what the shop or Stripe wrote about refunds, disputes and the cancellation.
 */
export class OldOrderService {
  private readonly database: Database
  private readonly shop: ShopSettings
  private readonly store: OrderStore
  private readonly log: Logger

  constructor(services: { database: Database; shop: ShopSettings; store: OrderStore; log: Logger }) {
    this.database = services.database
    this.shop = services.shop
    this.store = services.store
    this.log = services.log
  }

  /** Every order is a step of its own, so a run that stops in the middle leaves the rest to the next one. */
  async removePersonalData(): Promise<void> {
    const createdBefore = startOfKeptYears(new Date(), this.shop.keepOrderDataYears)
    const orders = this.database.orders.aggregate<{ _id: ObjectId }>(oldOrdersWithoutAccount(createdBefore), { batchSize: BATCH })
    let orderCount = 0
    for await (const { _id } of orders) {
      try {
        if (await this.removeFrom(_id)) orderCount++
      } catch (error) {
        this.log.error({ err: error, orderId: _id }, 'The personal data of an old order could not be removed. It is tried again')
      }
    }
    if (orderCount > 0) this.log.info({ orderCount, createdBefore }, 'The personal data of old orders was removed')
  }

  /**
   * Returns whether this call removed the data. It looks at the order again, because a refund can start at the same moment, or another server can
   * be faster. The account is not looked up again: a deleted one never comes back.
   */
  private async removeFrom(id: ObjectId): Promise<boolean> {
    let isRemoved = false
    await this.store.change(id, (order) => {
      // `change` starts again when somebody else was faster. Then the first round did not count.
      isRemoved = false
      if (order.personalDataRemovedAt || !isSettled(order)) return false
      clearPersonalData(order)
      order.personalDataRemovedAt = new Date()
      isRemoved = true
    })
    return isRemoved
  }
}

const isFromShop = (reason: string): boolean => Object.values(SHOP_REASONS).includes(reason)

function clearPersonalData(order: OrderDocument): void {
  // The id stays: it is in a unique index, and no other account ever gets it.
  order.customer = { id: order.customer.id, name: REMOVED, email: '' }
  order.shippingAddress = { name: REMOVED, line1: REMOVED, line2: '', postalCode: REMOVED, city: REMOVED, state: '', country: order.shippingAddress.country }
  // Whoever knows the rest of the order could find the address by trying.
  order.checkoutHash = ''
  order.paidWith = null
  if (order.shipment) order.shipment.trackingNumber = ''
  // The same text as in the notes of `paymentFailed`.
  order.paymentError = null
  for (const refund of order.refunds) {
    if (!isFromShop(refund.reason)) refund.reason = ''
  }
  // When they withdrew, from what, and which admin closed it stay.
  for (const withdrawal of order.withdrawals ?? []) Object.assign(withdrawal, { name: '', email: '' })
  for (const event of order.events) {
    // The note of a refund is its reason. One that was paid another way has it on `refundSucceeded`.
    if (!HARMLESS_NOTES.includes(event.type) && !isFromShop(event.note)) event.note = ''
    // Everything else is done by admins, whose names stay.
    if (event.type === 'created' || event.type === 'cancelled') event.by = null
  }
}
