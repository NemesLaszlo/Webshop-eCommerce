import { z } from 'zod'
import { amountSchema, dateSchema, sumSchema, text } from '../common.ts'

export const REFUND_STATUSES = ['pending', 'succeeded', 'failed'] as const
export type RefundStatus = (typeof REFUND_STATUSES)[number]

/**
 * What a dispute is to the shop. `inquiry`: the bank only asks, and a refund can end it. `open`: the bank decides. `won`: the shop keeps the
 * money. `lost`: the bank took it. `closed`: an inquiry that ended, or a dispute that the version before stored without its result.
 */
export const DISPUTE_STATES = ['inquiry', 'open', 'won', 'lost', 'closed'] as const
export type DisputeState = (typeof DISPUTE_STATES)[number]
/** The note in the history when money was recorded as paid back another way, but the payment is in a Stripe account that the shop cannot ask. */
export const NOT_CHECKED_AT_STRIPE = 'The shop could not check this at Stripe: the account of its keys does not know the payment.'

/** How somebody paid. No more of a card than this is stored or shown. */
export const paidWithDTO = z.object({
  /** Stripe's word for it, such as `card`, `sepa_debit` or `klarna`. New ones can appear at any time, because they are switched on in the Dashboard. */
  type: z.string(),
  /** Stripe's word for it, such as `visa`. Null for everything but cards, and so is `last4`. */
  brand: z.string().nullable(),
  last4: z.string().nullable(),
}).meta({ id: 'PaidWithDTO' })
export type PaidWithDTO = z.infer<typeof paidWithDTO>

export const paymentDTO = z.object({
  /** Opens Stripe's payment form for this order. Never log it or put it into a URL. */
  clientSecret: z.string(),
}).meta({ id: 'PaymentDTO' })
export type PaymentDTO = z.infer<typeof paymentDTO>

export const refundDTO = z.object({
  id: z.string(),
  amount: amountSchema,
  status: z.enum(REFUND_STATUSES),
  reason: z.string(),
  createdAt: dateSchema,
  /** An admin paid it another way and only recorded it here. Stripe knows nothing about it. */
  isOutsideStripe: z.boolean(),
  /**
   * It failed here, but Stripe says that it succeeded or is still on its way. Somebody has to look at the payment before anything else is paid back.
   * False again when the amount was recorded as paid back another way since then.
   */
  isSucceededAtStripe: z.boolean(),
}).meta({ id: 'RefundDTO' })
export type RefundDTO = z.infer<typeof refundDTO>

export const disputeDTO = z.object({
  id: z.string(),
  state: z.enum(DISPUTE_STATES),
  /** In `currency`, which can be another one than that of the order. Both are null until Stripe reports a dispute again that the version before stored. */
  amount: sumSchema.nullable(),
  currency: z.string().nullable(),
  /** Until when Stripe takes an answer. Null when there is nothing to answer. */
  dueBy: dateSchema.nullable(),
  /** Whether Stripe still pays back while it is open. */
  isRefundable: z.boolean(),
}).meta({ id: 'DisputeDTO' })
export type DisputeDTO = z.infer<typeof disputeDTO>

/**
 * `none`: nobody has opened the payment form yet, or the order is from the demo data. `unknown`: Stripe does not know the payment, as
 * after the keys changed to those of another account. `open`: it waits for the customer, also after a declined card.
 */
export const PAYMENT_STATES = ['none', 'unknown', 'open', 'processing', 'succeeded', 'cancelled'] as const
export type PaymentState = (typeof PAYMENT_STATES)[number]

/** How likely Stripe thinks a fraud is. */
export const RISK_LEVELS = ['normal', 'elevated', 'highest'] as const
export type RiskLevel = (typeof RISK_LEVELS)[number]

/** The payment as Stripe has it now. Amounts are in the currency of the order, except for the fee. */
export const adminPaymentDTO = z.object({
  state: z.enum(PAYMENT_STATES),
  /** The last try to pay, also one that failed. Null when nobody has tried, or when `notRead` says that it could not be read. */
  charge: z.object({
    /** Null when Stripe did not tell it, and once the personal data of the order was removed. So is `receiptUrl`. */
    paidWith: paidWithDTO.nullable(),
    /** Zero until the money is there. */
    charged: sumSchema,
    refunded: sumSchema,
    /** Null when Stripe did not rate it, as with everything but cards. */
    risk: z.enum(RISK_LEVELS).nullable(),
    /** The page of Stripe with the receipt. */
    receiptUrl: z.string().nullable(),
  }).nullable(),
  /**
   * What Stripe keeps, in the currency of the Stripe account. That can be one that the shop cannot sell in; `formatMoney` takes it. Null
   * without a payment that succeeded, up to an hour after it, or when `notRead` says that it could not be read.
   */
  fee: z.object({ amount: sumSchema, currency: z.string() }).nullable(),
  /**
   * Charged, minus refunds and the fee. Below zero when everything was paid back, because Stripe keeps its fee. Null when it cannot be
   * told: without the fee, when that is in another currency, or after a dispute, which takes money that is not in these numbers.
   */
  left: z.int().nullable(),
  /** The part that is missing, although Stripe may have it. Without the charge there is no fee either. */
  notRead: z.object({
    part: z.enum(['charge', 'fee']),
    /** `notAllowed`: the key of the shop lacks the right, which stays so until somebody changes the key. `noAnswer`: try again later. */
    reason: z.enum(['notAllowed', 'noAnswer']),
  }).nullable(),
}).meta({ id: 'AdminPaymentDTO' })
export type AdminPaymentDTO = z.infer<typeof adminPaymentDTO>

export const refundOrderDTO = z.object({
  /** Made by the client, so that sending the same refund twice pays it back once. */
  refundId: z.uuid(),
  amount: amountSchema.min(1, 'The amount must be more than zero.'),
  reason: text(200),
  /** Puts all items of the order back into stock. */
  restock: z.boolean(),
}).meta({ id: 'RefundOrderDTO' })
export type RefundOrderDTO = z.infer<typeof refundOrderDTO>

/** A payback that an admin makes without Stripe. The same `refundId` twice records it once. */
export const settleRefundDTO = refundOrderDTO.omit({ restock: true }).meta({ id: 'SettleRefundDTO' })
export type SettleRefundDTO = z.infer<typeof settleRefundDTO>

/** `thin`: Stripe sends events in a form that the shop cannot read. `failed`: the shop could not handle one, and Stripe sends it again. */
export const WEBHOOK_REFUSALS = ['thin', 'failed'] as const
export type WebhookRefusal = (typeof WEBHOOK_REFUSALS)[number]
