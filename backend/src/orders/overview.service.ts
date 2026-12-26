import { MAX_LOW_STOCK_NAMED, type OverviewDTO } from '@webshop/shared'
import type { Database } from '../database/database.ts'
import type { ShopSettings } from '../settings/shop.ts'
import type { PolicyService } from '../shop/policy.service.ts'
import { HAS_OPEN_DISPUTE, HAS_OWED_REFUND, HAS_TO_BE_SHIPPED, HAS_WITHDRAWAL_TO_PAY_BACK, IS_TEST_ORDER } from './order.store.ts'
import { REST } from './orderMoney.ts'
import type { StripeStatus } from './stripeStatus.ts'

const DAYS = 30
const DAY = 24 * 60 * 60_000

/** The first page of the admins. Days are in UTC. */
export class OverviewService {
  private readonly database: Database
  private readonly lowStock: number
  private readonly policies: PolicyService
  private readonly stripeStatus: StripeStatus
  private readonly isLive: boolean

  /** `isLive`: the shop runs with live keys. */
  constructor(database: Database, { lowStock }: ShopSettings, policies: PolicyService, stripeStatus: StripeStatus, isLive: boolean) {
    this.database = database
    this.lowStock = lowStock
    this.policies = policies
    this.stripeStatus = stripeStatus
    this.isLive = isLive
  }

  async get(): Promise<OverviewDTO> {
    const today = new Date().setUTCHours(0, 0, 0, 0)
    const from = new Date(today - (DAYS - 1) * DAY)
    const [paid, toShipCount, openDisputeCount, owedRefundCount, lowStock, emptyPages, withdrawalCount, webhook] = await Promise.all([
      this.database.orders.aggregate<{ _id: string; revenue: number; orderCount: number }>([
        // With test keys they all count, or somebody who tries out the shop would see nothing.
        { $match: { paidAt: { $gte: from }, ...(this.isLive && { $nor: [IS_TEST_ORDER] }) } },
        {
          $group: {
            _id: { $dateToString: { date: '$paidAt', format: '%Y-%m-%d' } },
            revenue: { $sum: REST },
            orderCount: { $sum: 1 },
          },
        },
      ]).toArray(),
      this.database.orders.countDocuments(HAS_TO_BE_SHIPPED),
      this.database.orders.countDocuments(HAS_OPEN_DISPUTE),
      this.database.orders.countDocuments(HAS_OWED_REFUND),
      this.database.products.find({ isActive: true, stock: { $lte: this.lowStock } }).sort({ stock: 1, _id: 1 }).limit(MAX_LOW_STOCK_NAMED).toArray(),
      this.policies.listEmpty(),
      this.database.orders.countDocuments(HAS_WITHDRAWAL_TO_PAY_BACK),
      this.stripeStatus.summary(),
    ])
    const byDay = new Map(paid.map((day) => [day._id, day]))
    const days = Array.from({ length: DAYS }, (_, index) => {
      const day = new Date(from.getTime() + index * DAY).toISOString().slice(0, 10)
      return { day, revenue: byDay.get(day)?.revenue ?? 0, orderCount: byDay.get(day)?.orderCount ?? 0 }
    })
    return {
      revenue: days.reduce((sum, day) => sum + day.revenue, 0),
      orderCount: days.reduce((sum, day) => sum + day.orderCount, 0),
      toShipCount,
      openDisputeCount,
      owedRefundCount,
      withdrawalCount,
      lowStock: lowStock.map((product) => ({ id: product._id.toHexString(), name: product.name, stock: product.stock })),
      days,
      emptyPages,
      webhook,
    }
  }
}
