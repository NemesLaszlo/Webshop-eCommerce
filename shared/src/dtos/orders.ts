import { z } from 'zod'
import { amountSchema, dateSchema, flagQuery, idSchema, MAX_AMOUNT, optionalText, pageQuery, searchQuery, sumSchema, text } from '../common.ts'
import { CURRENCIES } from '../money.ts'
import { emailSchema } from './accounts.ts'
import { disputeDTO, paidWithDTO, refundDTO } from './payments.ts'
import { orderPoliciesDTO } from './policies.ts'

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

export const ORDER_EVENT_TYPES = [
  'created', 'paymentFailed', 'paymentProcessing', 'paid', 'shipped', 'delivered', 'cancelled',
  'refundRequested', 'refundSucceeded', 'refundFailed', 'disputeOpened', 'disputeClosed',
] as const
export type OrderEventType = (typeof ORDER_EVENT_TYPES)[number]

export const MAX_CART_LINES = 50
export const MAX_QUANTITY = 99

export const cartItemDTO = z.object({ productId: idSchema, quantity: z.int().min(1).max(MAX_QUANTITY) }).meta({ id: 'CartItemDTO' })
export type CartItemDTO = z.infer<typeof cartItemDTO>

const cartItems = z.array(cartItemDTO).max(MAX_CART_LINES)
  .refine((items) => new Set(items.map((item) => item.productId)).size === items.length, 'Every product may appear only once.')

export const totalsDTO = z.object({ items: sumSchema, shipping: sumSchema, tax: sumSchema, total: sumSchema }).meta({ id: 'TotalsDTO' })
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
  expectedTotal: sumSchema.max(MAX_AMOUNT, 'This is more than one order can cost. Please order less at once.'),
  /** What the page linked above its button. When one of them is no longer the current one, nothing is ordered. Only a page of the version before leaves it out. */
  policies: orderPoliciesDTO.optional(),
}).meta({ id: 'CreateOrderDTO' })
export type CreateOrderDTO = z.infer<typeof createOrderDTO>

export const orderLineDTO = quoteLineDTO.omit({ available: true }).meta({ id: 'OrderLineDTO' })
export type OrderLineDTO = z.infer<typeof orderLineDTO>

export const shipmentDTO = z.object({ carrier: z.string(), trackingNumber: z.string(), shippedAt: dateSchema }).meta({ id: 'ShipmentDTO' })
export type ShipmentDTO = z.infer<typeof shipmentDTO>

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
    owed: sumSchema,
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
