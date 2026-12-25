import type { OverviewDTO } from '@webshop/contracts'
import { LOW_STOCK } from '../catalog/product.service.ts'
import type { Database } from '../database/database.ts'

const DAYS = 30
const DAY = 24 * 60 * 60_000

/** The first page of the admins. Days are in UTC. */
export class OverviewService {
  private readonly database: Database

  constructor(database: Database) {
    this.database = database
  }

  async get(): Promise<OverviewDTO> {
    const today = new Date().setUTCHours(0, 0, 0, 0)
    const from = new Date(today - (DAYS - 1) * DAY)
    // An order whose whole amount is on its way back is still paid, but it cannot be shipped.
    const [paid, toShipCount, lowStock] = await Promise.all([
      this.database.orders.aggregate<{ _id: string; revenue: number; orderCount: number }>([
        { $match: { paidAt: { $gte: from } } },
        {
          $group: {
            _id: { $dateToString: { date: '$paidAt', format: '%Y-%m-%d' } },
            revenue: { $sum: { $subtract: ['$totals.total', '$refundedAmount'] } },
            orderCount: { $sum: 1 },
          },
        },
      ]).toArray(),
      this.database.orders.countDocuments({ status: 'paid', $expr: { $lt: ['$refundedAmount', '$totals.total'] } }),
      this.database.products.find({ isActive: true, stock: { $lte: LOW_STOCK } }).sort({ stock: 1, _id: 1 }).limit(10).toArray(),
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
      lowStock: lowStock.map((product) => ({ id: product._id.toHexString(), name: product.name, stock: product.stock })),
      days,
    }
  }
}
