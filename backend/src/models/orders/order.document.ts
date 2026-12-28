import type { AddressDTO, CancelReason, Currency, OrderEventType, OrderPoliciesDTO, OrderStatus, PaidWithDTO, RefundStatus, TotalsDTO } from '@webshop/shared'
import type { ObjectId } from 'mongodb'

/** Name and price as they were when the order was made. */
export interface OrderLine {
  productId: ObjectId
  slug: string
  name: string
  imageId: ObjectId | null
  unitPrice: number
  quantity: number
}

export interface OrderRefund {
  /** Ours, and also the idempotency key at Stripe. A refund made in the Stripe Dashboard has Stripe's id here. */
  id: string
  stripeRefundId: string | null
  amount: number
  status: RefundStatus
  reason: string
  createdAt: Date
  /** An admin paid it another way than through Stripe, and `stripeRefundId` stays null. Missing in a refund of the version before, which means no. */
  isOutsideStripe?: boolean
  /** It failed here, but Stripe says that it succeeded or is still on its way. It still does not count as paid back: a person has to look. Missing means no. */
  isSucceededAtStripe?: boolean
}

/**
 * What Stripe said about a dispute when it was read last. In an entry of the version before, everything after `isOpen` is missing until
 * the next report about it. `disputeStateOf` and `isBlocked` in `orderMoney.ts` say what it means.
 */
export interface OrderDispute {
  /** Stripe's. */
  id: string
  isOpen: boolean
  /** Stripe's word for it, also one that Stripe adds later. */
  status?: string
  amount?: number
  /** Can be another one than that of the order. */
  currency?: string
  /** Until when Stripe takes an answer. */
  dueBy?: Date | null
  /** Whether Stripe pays back while it is open. */
  isRefundable?: boolean
}

/** A customer said that they withdraw from the contract. It moves no money and changes no status: an admin decides. See `WithdrawalService`. */
export interface OrderWithdrawal {
  /** When the server received it. */
  statedAt: Date
  /** As typed in the form without a sign-in, or the name of the account. Empty once the personal data was removed, like `email`. */
  name: string
  /** Where the confirmation went. For the form, also to the address of the account when that is another one. */
  email: string
  /** Through the account, or through the form without a sign-in. */
  isSignedIn: boolean
  /** Whole lines of the order, with those of the statement that it replaced. Null is all of it. */
  productIds: ObjectId[] | null
  /** At most the last one is open. False once an admin closed it, or once a statement with more items replaced it. `closedBy` is null for the second. */
  isOpen: boolean
  closedAt: Date | null
  closedBy: string | null
}

export interface OrderEvent {
  type: OrderEventType
  at: Date
  by: string | null
  note: string
}

export interface OrderDocument {
  _id: ObjectId
  number: string
  status: OrderStatus
  customer: { id: ObjectId; name: string; email: string }
  checkoutId: string
  /** Of what was ordered. A second order with the same checkoutId must be the same. */
  checkoutHash: string
  lines: OrderLine[]
  shippingAddress: AddressDTO
  /** The versions of Terms and Returns that it was placed under. Null when nobody recorded them. Missing in an order that the version before made while both ran. */
  policies?: OrderPoliciesDTO | null
  currency: Currency
  totals: TotalsDTO
  taxPercent: number
  /** Null as soon as the order is no longer waiting for the payment. */
  reservedUntil: Date | null
  paymentIntentId: string | null
  /**
   * Whether the payment is about real money, as Stripe said when it was opened. Null or missing means that the shop does not know it: there is no
   * payment, or it is older than this field. While an order waits for its payment, the next answer of Stripe fills it in. For all others, `delete-test-orders` asks.
   */
  isLive?: boolean | null
  isPaymentProcessing: boolean
  paymentError: string | null
  /** The charges at Stripe that failed, one for each try to pay. Missing in an order that the version before made while both ran. */
  failedChargeIds?: string[]
  paidAt: Date | null
  /** Saved together with "paid". Null when Stripe did not tell it at that moment; nobody asks again. */
  paidWith: PaidWithDTO | null
  shipment: { carrier: string; trackingNumber: string; shippedAt: Date } | null
  deliveredAt: Date | null
  cancelledAt: Date | null
  cancelReason: CancelReason | null
  refunds: OrderRefund[]
  /** The refunds that succeeded or are on their way. */
  refundedAmount: number
  /**
   * What the customer should have got back, but did not, because a refund failed. A later refund counts as its repetition. A dispute never
   * changes it, so what is owed after the bank took money is less: see `owedOf`.
   */
  owedAmount: number
  /** What the bank took back because of disputes, for the queries. Everything else asks `lostAmountOf`. Missing in an order that the version before made while both ran. */
  lostAmount?: number
  isRestocked: boolean
  /** By Stripe's id. One payment can have several, and the end of one can be reported before its start. */
  disputes: OrderDispute[]
  /** The oldest first. Only the last one can be open. Missing in an order that the version before made while both ran. */
  withdrawals?: OrderWithdrawal[]
  events: OrderEvent[]
  /** Since then the name, the addresses and every text that could lead to the person are gone, for good. Null while they are there. See `OldOrderService`. */
  personalDataRemovedAt: Date | null
  createdAt: Date
  updatedAt: Date
}
