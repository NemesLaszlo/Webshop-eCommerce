import { z } from 'zod'
import { idSchema } from '../common.ts'
import { WEBHOOK_REFUSALS } from './payments.ts'
import { POLICY_SLUGS } from './policies.ts'

export const overviewDTO = z.object({
  /** Paid orders of the last 30 days, minus what was refunded of them and what banks took back. */
  revenue: z.int(),
  orderCount: z.int(),
  /** The orders with `isToBeShipped`. */
  toShipCount: z.int(),
  /** Orders with a dispute that is still open. One order can be in this number and in the next. */
  openDisputeCount: z.int(),
  /** Orders with a refund that failed and was not repeated, so that the customer still waits for the money. Not those where the bank took it. */
  owedRefundCount: z.int(),
  /** Orders with an open withdrawal and money that is left, so that an admin has to pay it back or close the request. */
  withdrawalCount: z.int(),
  lowStock: z.array(z.object({ id: idSchema, name: z.string(), stock: z.int() })),
  /** One entry for each of the last 30 days, the oldest first. */
  days: z.array(z.object({ day: z.iso.date(), revenue: z.int(), orderCount: z.int() })),
  /** The pages that customers cannot read, because they were never written or were taken away, or hold a demo text while the shop is online. */
  emptyPages: z.array(z.enum(POLICY_SLUGS)),
  /** Whether the events of Stripe reach the shop. Something is wrong when `refusedAt` or `missedAt` is not null. */
  webhook: z.object({
    /** When the shop took an event the last time. Null when it never did. */
    acceptedAt: z.iso.datetime().nullable(),
    /** When it refused the last one. Null when it took one after that. */
    refusedAt: z.iso.datetime().nullable(),
    refusedReason: z.enum(WEBHOOK_REFUSALS).nullable(),
    /** From when an event is that Stripe has and the webhook did not get. Null when a newer one arrived, and always for a shop that is not online. */
    missedAt: z.iso.datetime().nullable(),
  }),
}).meta({ id: 'OverviewDTO' })
export type OverviewDTO = z.infer<typeof overviewDTO>
