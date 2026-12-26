import { z } from 'zod'
import { amountSchema, dateSchema, flagQuery, idSchema, MAX_AMOUNT, optionalText, pageQuery, searchQuery, text } from './common.ts'
import { CURRENCIES } from './money.ts'
import { orderPoliciesDTO, POLICY_SLUGS } from './pages.ts'

/**
 * pendingPayment → paid → shipped → delivered. An order that is not paid in time becomes cancelled, and one whose whole amount went
 * back becomes refunded, also when the bank of the customer took the money. Cancelled is final. Refunded is not: when the bank sends
 * the money back, the order is again what it was.
 */
export const ORDER_STATUSES = ['pendingPayment', 'paid', 'shipped', 'delivered', 'cancelled', 'refunded'] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

/**
 * Why an order was cancelled: the customer did it, it was not paid in time, the same customer started another checkout, or the shop or
 * Stripe did it.
 */
export const CANCEL_REASONS = ['customer', 'expired', 'newCheckout', 'shop'] as const
export type CancelReason = (typeof CANCEL_REASONS)[number]

/** Whether anything may be paid back. A cancelled order has a refund when its money came too late, and when that one failed, an admin can try it again. */
export const isRefundable = ({ status, refunds }: { status: OrderStatus; refunds: readonly unknown[] }): boolean =>
  ['paid', 'shipped', 'delivered'].includes(status) || (status === 'cancelled' && refunds.length > 0)

export const REFUND_STATUSES = ['pending', 'succeeded', 'failed'] as const
export type RefundStatus = (typeof REFUND_STATUSES)[number]

/**
 * What a dispute is to the shop. `inquiry`: the bank only asks, and a refund can end it. `open`: the bank decides. `won`: the shop keeps the
 * money. `lost`: the bank took it. `closed`: an inquiry that ended, or a dispute that the version before stored without its result.
 */
export const DISPUTE_STATES = ['inquiry', 'open', 'won', 'lost', 'closed'] as const
export type DisputeState = (typeof DISPUTE_STATES)[number]

export const ORDER_EVENT_TYPES = [
  'created', 'paymentFailed', 'paymentProcessing', 'paid', 'shipped', 'delivered', 'cancelled',
  'refundRequested', 'refundSucceeded', 'refundFailed', 'disputeOpened', 'disputeClosed',
] as const
export type OrderEventType = (typeof ORDER_EVENT_TYPES)[number]
/** The note in the history when money was recorded as paid back another way, but the payment is in a Stripe account that the shop cannot ask. */
export const NOT_CHECKED_AT_STRIPE = 'The shop could not check this at Stripe: the account of its keys does not know the payment.'

export const MAX_CART_LINES = 50
export const MAX_QUANTITY = 99

export const cartItemDTO = z.object({ productId: idSchema, quantity: z.int().min(1).max(MAX_QUANTITY) }).meta({ id: 'CartItemDTO' })
export type CartItemDTO = z.infer<typeof cartItemDTO>

const cartItems = z.array(cartItemDTO).max(MAX_CART_LINES)
  .refine((items) => new Set(items.map((item) => item.productId)).size === items.length, 'Every product may appear only once.')

/** Without a maximum: the total of a cart can be more than one payment may be. */
const sum = z.int().min(0)
export const totalsDTO = z.object({ items: sum, shipping: sum, tax: sum, total: sum }).meta({ id: 'TotalsDTO' })
export type TotalsDTO = z.infer<typeof totalsDTO>

export const quoteCartDTO = z.object({ items: cartItems }).meta({ id: 'QuoteCartDTO' })
export type QuoteCartDTO = z.infer<typeof quoteCartDTO>

export const quoteLineDTO = z.object({
  productId: idSchema,
  slug: z.string(),
  name: z.string(),
  imageId: idSchema.nullable(),
  unitPrice: amountSchema,
  quantity: z.int(),
  /** How many can be bought now, at most. Less than `quantity` means that the line cannot be ordered as it is. */
  available: z.int(),
}).meta({ id: 'QuoteLineDTO' })
export type QuoteLineDTO = z.infer<typeof quoteLineDTO>

export const quoteDTO = z.object({
  lines: z.array(quoteLineDTO),
  /** Products from the cart that are no longer sold. */
  missingProductIds: z.array(idSchema),
  totals: totalsDTO,
  /** False when a line cannot be ordered, a product is missing, or the total is more than `MAX_AMOUNT`. */
  canOrder: z.boolean(),
}).meta({ id: 'QuoteDTO' })
export type QuoteDTO = z.infer<typeof quoteDTO>

export const addressDTO = z.object({
  name: text(100),
  line1: text(120),
  line2: optionalText(120),
  postalCode: text(20),
  city: text(80),
  state: optionalText(80),
  /** ISO 3166-1, such as HU. */
  country: z.string().regex(/^[A-Z]{2}$/, 'Choose a country.'),
}).meta({ id: 'AddressDTO' })
export type AddressDTO = z.infer<typeof addressDTO>

export const createOrderDTO = z.object({
  /** Made by the client for one checkout. Sending the same order again returns the first one instead of a second. */
  checkoutId: z.uuid(),
  items: cartItems.min(1, 'The cart is empty.'),
  shippingAddress: addressDTO,
  /** The total that the customer saw. When a price has changed since, nothing is ordered. */
  expectedTotal: sum.max(MAX_AMOUNT, 'This is more than one order can cost. Please order less at once.'),
  /** What the page linked above its button. When one of them is no longer the current one, nothing is ordered. Only a page of the version before leaves it out. */
  policies: orderPoliciesDTO.optional(),
}).meta({ id: 'CreateOrderDTO' })
export type CreateOrderDTO = z.infer<typeof createOrderDTO>

export const orderLineDTO = quoteLineDTO.omit({ available: true }).meta({ id: 'OrderLineDTO' })
export type OrderLineDTO = z.infer<typeof orderLineDTO>

export const shipmentDTO = z.object({ carrier: z.string(), trackingNumber: z.string(), shippedAt: dateSchema }).meta({ id: 'ShipmentDTO' })
export type ShipmentDTO = z.infer<typeof shipmentDTO>

/** How somebody paid. No more of a card than this is stored or shown. */
export const paidWithDTO = z.object({
  /** Stripe's word for it, such as `card`, `sepa_debit` or `klarna`. New ones can appear at any time, because they are switched on in the Dashboard. */
  type: z.string(),
  /** Stripe's word for it, such as `visa`. Null for everything but cards, and so is `last4`. */
  brand: z.string().nullable(),
  last4: z.string().nullable(),
}).meta({ id: 'PaidWithDTO' })
export type PaidWithDTO = z.infer<typeof paidWithDTO>

export const orderSummaryDTO = z.object({
  id: idSchema,
  number: z.string(),
  status: z.enum(ORDER_STATUSES),
  total: amountSchema,
  currency: z.enum(CURRENCIES),
  itemCount: z.int(),
  createdAt: dateSchema,
}).meta({ id: 'OrderSummaryDTO' })
export type OrderSummaryDTO = z.infer<typeof orderSummaryDTO>

export const orderDTO = orderSummaryDTO.omit({ total: true }).extend({
  lines: z.array(orderLineDTO),
  totals: totalsDTO,
  taxPercent: z.number(),
  shippingAddress: addressDTO,
  /** The versions of Terms and Returns that the order was placed under. Null when that was not recorded. */
  policies: orderPoliciesDTO.nullable(),
  /** Until then the goods are held for this customer. Only while the payment is pending. */
  reservedUntil: dateSchema.nullable(),
  /** The bank is still working on it, as with a direct debit. */
  isPaymentProcessing: z.boolean(),
  /** Why the last try to pay did not work. */
  paymentError: z.string().nullable(),
  paidAt: dateSchema.nullable(),
  /** Null until it is paid, and also afterwards when Stripe did not tell. So never take it for the sign that an order is paid. */
  paidWith: paidWithDTO.nullable(),
  /** A paid order waits for its parcel. False for a paid order means that its goods or all of its money went back, so none will be sent. */
  isToBeShipped: z.boolean(),
  shipment: shipmentDTO.nullable(),
  deliveredAt: dateSchema.nullable(),
  /** Both null unless the order was cancelled. */
  cancelledAt: dateSchema.nullable(),
  cancelReason: z.enum(CANCEL_REASONS).nullable(),
  /** The refunds that arrived or are on their way, so it can go down again. What the customer has got is in `moneyBack`. */
  refundedAmount: amountSchema,
  moneyBack: z.object({
    /** What was paid back. */
    paid: amountSchema,
    /** The part of `paid` that did not go through the payment, but another way, such as a bank transfer. */
    paidOutside: amountSchema,
    /** What is on its way. It can still fail. */
    pending: amountSchema,
    /** What a failed refund should have paid back, and nothing has since then. Never more than what is left of the payment. */
    owed: sum,
    /** What the bank of the customer took back after a dispute. */
    reversed: amountSchema,
    /** Something is owed, but a dispute is open, and the bank decides first who gets the money. */
    isWaitingForBank: z.boolean(),
  }),
}).meta({ id: 'OrderDTO' })
export type OrderDTO = z.infer<typeof orderDTO>

export const queryOrdersDTO = z.object(pageQuery)
export type QueryOrdersDTO = z.infer<typeof queryOrdersDTO>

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
  amount: sum.nullable(),
  currency: z.string().nullable(),
  /** Until when Stripe takes an answer. Null when there is nothing to answer. */
  dueBy: dateSchema.nullable(),
  /** Whether Stripe still pays back while it is open. */
  isRefundable: z.boolean(),
}).meta({ id: 'DisputeDTO' })
export type DisputeDTO = z.infer<typeof disputeDTO>

export const orderEventDTO = z.object({
  type: z.enum(ORDER_EVENT_TYPES),
  at: dateSchema,
  /** Who did it. Null: the shop itself or Stripe. */
  by: z.string().nullable(),
  note: z.string(),
}).meta({ id: 'OrderEventDTO' })
export type OrderEventDTO = z.infer<typeof orderEventDTO>

export const adminOrderDTO = orderDTO.extend({
  customer: z.object({ id: idSchema, name: z.string(), email: z.string() }),
  refunds: z.array(refundDTO),
  /** The most that can be paid back now. Zero while a dispute is in the way. Whether the status allows a refund is in `isRefundable`. */
  refundable: amountSchema,
  isRestocked: z.boolean(),
  /** True while any dispute is open, an inquiry too. */
  isDisputed: z.boolean(),
  disputes: z.array(disputeDTO),
  paymentIntentId: z.string().nullable(),
  /** Since then the name, the email and the address are gone, and the texts in their place mean nothing. Only the country is still true. */
  personalDataRemovedAt: dateSchema.nullable(),
  events: z.array(orderEventDTO),
}).meta({ id: 'AdminOrderDTO' })
export type AdminOrderDTO = z.infer<typeof adminOrderDTO>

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
    charged: sum,
    refunded: sum,
    /** Null when Stripe did not rate it, as with everything but cards. */
    risk: z.enum(RISK_LEVELS).nullable(),
    /** The page of Stripe with the receipt. */
    receiptUrl: z.string().nullable(),
  }).nullable(),
  /**
   * What Stripe keeps, in the currency of the Stripe account. That can be one that the shop cannot sell in; `formatMoney` takes it. Null
   * without a payment that succeeded, up to an hour after it, or when `notRead` says that it could not be read.
   */
  fee: z.object({ amount: sum, currency: z.string() }).nullable(),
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

export const adminOrderSummaryDTO = orderSummaryDTO.extend({
  customerName: z.string(),
  customerEmail: z.string(),
  isDisputed: z.boolean(),
  /** See `adminOrderDTO`. */
  personalDataRemovedAt: dateSchema.nullable(),
}).meta({ id: 'AdminOrderSummaryDTO' })
export type AdminOrderSummaryDTO = z.infer<typeof adminOrderSummaryDTO>

export const queryAdminOrdersDTO = z.object({
  ...pageQuery,
  status: z.enum(ORDER_STATUSES).optional(),
  /** The number of the order, or a part of the customer's name or email address. */
  search: searchQuery,
  /** The orders that the overview counts in `openDisputeCount` and `owedRefundCount`. */
  needsAttention: flagQuery.optional(),
  /** The orders that the overview counts in `toShipCount`. */
  toShip: flagQuery.optional(),
})
export type QueryAdminOrdersDTO = z.infer<typeof queryAdminOrdersDTO>

export const shipOrderDTO = z.object({ carrier: text(60), trackingNumber: optionalText(100) }).meta({ id: 'ShipOrderDTO' })
export type ShipOrderDTO = z.infer<typeof shipOrderDTO>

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

export const shopConfigDTO = z.object({
  name: z.string(),
  currency: z.enum(CURRENCIES),
  countries: z.array(z.string()),
  shippingFee: amountSchema,
  freeShippingFrom: amountSchema.nullable(),
  taxPercent: z.number(),
  /** After so many full calendar years, the name and the address disappear from the orders of a deleted account. */
  keepOrderDataYears: z.int(),
  /** How long the goods are held for somebody who has not paid. */
  reservationMinutes: z.int(),
  /** With this many pieces or fewer, a product is running out. */
  lowStock: z.int(),
  /** How long the link to set a new password works. `toDurationText` makes words of it. */
  resetLinkMinutes: z.int(),
  /** The same for the link to confirm an email address. */
  emailLinkMinutes: z.int(),
  /** How many emails with a link to confirm an address one mailbox gets at most, and in what time. */
  mailboxLimit: z.object({ count: z.int(), minutes: z.int() }),
  /** The largest file of a picture. One MB is 1024 × 1024 bytes. */
  pictureMaxMb: z.int(),
  /** The largest picture. One megapixel is a million pixels. */
  pictureMaxMegapixels: z.int(),
  picturesPerProduct: z.int(),
  stripePublishableKey: z.string(),
}).meta({ id: 'ShopConfigDTO' })
export type ShopConfigDTO = z.infer<typeof shopConfigDTO>
