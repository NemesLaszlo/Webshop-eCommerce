import { z } from 'zod'
import { emailSchema } from './account.ts'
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

/** "Pay back by" on the order of a customer who withdrew is so many days after the statement. */
export const WITHDRAWAL_PAYBACK_DAYS = 14

/**
 * Whether a customer can withdraw from the order now, or from more of it: it is paid, not all of it went back, and no statement for the whole order
 * is open. `withdrawal` is the last statement. One that an admin closed does not count. No date is checked, because the shop cannot know when the
 * right ends. The server decides with it, and the pages show the link.
 */
export const takesWithdrawal = ({ status, withdrawal }: {
  status: OrderStatus
  withdrawal?: { closedAt: unknown; productIds: readonly unknown[] | null } | null | undefined
}): boolean =>
  ['paid', 'shipped', 'delivered'].includes(status) && (!withdrawal || withdrawal.closedAt !== null || withdrawal.productIds !== null)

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

/** Null is the whole order. Otherwise whole lines of it, by their product. */
const withdrawnProducts = z.array(idSchema).nullable()

/** The last statement of the customer that they withdraw from the contract. It moves no money and changes no status. */
export const withdrawalDTO = z.object({
  /** When the shop received it. */
  statedAt: dateSchema,
  /** Where the confirmation went. For the form without a sign-in, also to the address of the account when that is another one. */
  email: z.string(),
  /** Together with the items of the statement that it replaced, if there was an open one. */
  productIds: withdrawnProducts,
  /** When an admin closed it, or when a statement with more items replaced it. Null while it is open. */
  closedAt: dateSchema.nullable(),
}).meta({ id: 'WithdrawalDTO' })
export type WithdrawalDTO = z.infer<typeof withdrawalDTO>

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
  /**
   * A paid order waits for its parcel. False for a paid order means that its goods or all of its money went back, so none will be sent,
   * or the customer withdrew and the shop has not decided yet.
   */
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
  /** Null when the customer never withdrew. `takesWithdrawal` says whether they can now. */
  withdrawal: withdrawalDTO.nullable(),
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

export const adminWithdrawalDTO = withdrawalDTO.extend({
  /** As typed in the form without a sign-in, or the name of the account. Like `email`, it means nothing once the personal data was removed. */
  name: z.string(),
  /** True when it came through the account, false for the form without a sign-in. */
  isSignedIn: z.boolean(),
  /** The name of the admin. Null while it is open, and when a statement with more items replaced it. */
  closedBy: z.string().nullable(),
}).meta({ id: 'AdminWithdrawalDTO' })
export type AdminWithdrawalDTO = z.infer<typeof adminWithdrawalDTO>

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
  /** No real money was in it: it was paid with test keys, or it is from the demo data. False when the shop does not know it. */
  isTest: z.boolean(),
  /** Since then the name, the email and the address are gone, and the texts in their place mean nothing. Only the country is still true. */
  personalDataRemovedAt: dateSchema.nullable(),
  /** All statements, the oldest first. Only the last one can be open. */
  withdrawals: z.array(adminWithdrawalDTO),
  /**
   * `WITHDRAWAL_PAYBACK_DAYS` after the statement. When items were added to it, after the first one of the request. Null when no statement is open, or
   * when no money of the order is left.
   */
  payBackBy: dateSchema.nullable(),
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
  /** A statement is open, and money of the order is left. */
  hasWithdrawalToPayBack: z.boolean(),
  /** This and the next one: see `adminOrderDTO`. */
  isTest: z.boolean(),
  personalDataRemovedAt: dateSchema.nullable(),
}).meta({ id: 'AdminOrderSummaryDTO' })
export type AdminOrderSummaryDTO = z.infer<typeof adminOrderSummaryDTO>

export const queryAdminOrdersDTO = z.object({
  ...pageQuery,
  status: z.enum(ORDER_STATUSES).optional(),
  /** The number of the order, or a part of the customer's name or email address. */
  search: searchQuery,
  /** The orders that the overview counts in `openDisputeCount`, `owedRefundCount` and `withdrawalCount`. */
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

/**
 * Null is the whole order. The server checks that they are lines of the order. While a statement for a part is open, they are added to it, so it does
 * not matter whether its items are repeated here.
 */
export const withdrawOrderDTO = z.object({
  productIds: z.array(idSchema).min(1, 'Choose at least one item.').max(MAX_CART_LINES)
    .refine((ids) => new Set(ids).size === ids.length, 'Every product may appear only once.').nullable(),
}).meta({ id: 'WithdrawOrderDTO' })
export type WithdrawOrderDTO = z.infer<typeof withdrawOrderDTO>

/**
 * The name is printed in an email of the shop, and a stranger may have typed it. So it holds nothing that a mail program turns into a link: no
 * web address, no email address, no phone number. A period with two letters behind it is an address, also with characters between them that nobody
 * sees. The periods of other scripts count too, between any letters: browsers open "买买提．中国" as an address.
 */
const NAME_WITHOUT_LINKS = /^(?!.*[.．。｡][\p{M}\p{Cf}]*\p{L}[\p{M}\p{Cf}]*\p{L})[^\p{Nd}/:@／：＠]*$/u

const NAME_MESSAGE = 'Write only the name, without digits, slashes, colons or @. Put a space after a period, as in "Dr. Kovács".'

/** For somebody who is not signed in. It is always the whole order. */
export const withdrawByNumberDTO = z.object({
  name: text(100).regex(NAME_WITHOUT_LINKS, NAME_MESSAGE),
  orderNumber: z.string().trim().regex(/^[0-9]{1,12}$/, 'Write the number of the order, only digits.'),
  /** The address of the order, or the one that its account has today. */
  email: emailSchema,
}).meta({ id: 'WithdrawByNumberDTO' })
export type WithdrawByNumberDTO = z.infer<typeof withdrawByNumberDTO>

/** The statement that the admin has read. A newer one stays open, whether it replaced that one or came after another admin closed it. */
export const closeWithdrawalDTO = z.object({ statedAt: dateSchema }).meta({ id: 'CloseWithdrawalDTO' })
export type CloseWithdrawalDTO = z.infer<typeof closeWithdrawalDTO>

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
