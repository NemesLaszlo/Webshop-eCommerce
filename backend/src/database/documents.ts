import type {
  AddressDTO, CancelReason, Currency, OrderEventType, OrderPoliciesDTO, OrderStatus, PaidWithDTO, PolicySlug, RefundStatus, TotalsDTO, UserRole, WebhookRefusal,
} from '@webshop/shared'
import type { ObjectId } from 'mongodb'

/** What is stored. Fields that can be empty are null and not missing, so that a query for them finds every document. */

export interface UserDocument {
  _id: ObjectId
  name: string
  /** In small letters. Its owner opened a link that was sent there. Accounts of the demo and those from before the links count as confirmed. */
  email: string
  passwordHash: string
  role: UserRole
  isBlocked: boolean
  /** Grows with every order, review, sign-in, change of the profile and link for a new password of this person. See `UserService.lock`. */
  lockCount: number
  createdAt: Date
}

export interface SessionDocument {
  /** The SHA-256 of the token in the cookie. Somebody who reads the database cannot sign in with it. */
  _id: string
  userId: ObjectId
  expiresAt: Date
}

export interface PasswordResetDocument {
  /** The SHA-256 of the token in the link. */
  _id: string
  userId: ObjectId
  expiresAt: Date
}

/** A link that proves who reads the emails of an address. See `EmailLinkService`. */
export interface EmailLinkDocument {
  /** The SHA-256 of the token in the link. */
  _id: string
  /** The address that the link was sent to, in small letters. */
  email: string
  /** The account that wants to have the address. Null for a new customer. */
  userId: ObjectId | null
  /** MongoDB deletes it up to some minutes later, so every query has to look at the time too. */
  expiresAt: Date
}

export interface ProductDocument {
  _id: ObjectId
  slug: string
  name: string
  brand: string
  category: string
  description: string
  price: number
  imageIds: ObjectId[]
  stock: number
  isActive: boolean
  reviewCount: number
  ratingSum: number
  /** ratingSum / reviewCount, stored for sorting. Null without a review. */
  rating: number | null
  /** Name, brand and category in small letters without accents. */
  searchText: string
  /** Grows with every edit, but not when the stock changes. */
  version: number
  createdAt: Date
  updatedAt: Date
  /** The newest changes of the stock by admins. See `ProductService.adjustStock`. */
  lastAdjustmentIds: string[]
}

/** A picture whose files are in the storage. See `ImageService`. */
export interface ImageDocument {
  _id: ObjectId
  /** When it was uploaded, or when a product was last saved that showed it before or after. */
  usedAt: Date
  /** From then on no product can use it, because its files disappear. */
  isDeleting: boolean
}

export interface ReviewDocument {
  _id: ObjectId
  productId: ObjectId
  /** Null after the account was deleted. */
  userId: ObjectId | null
  author: string
  rating: number
  comment: string
  updatedAt: Date
}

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

/** One version of a page that admins write. It never changes. See `PolicyService`. */
export interface PolicyVersionDocument {
  _id: ObjectId
  slug: PolicySlug
  /** Counts from 1 for each page. The highest one is current. */
  version: number
  /** As it was typed. Empty when an admin took the page away. */
  text: string
  /** Comes from the demo data, so it counts as empty while the shop is online. */
  isDemo: boolean
  publishedAt: Date
  /** The name of the admin. Only admins see it. */
  publishedBy: string
}

/** An email that waits. It is deleted when the mail server has taken it, or a month after the last try. */
export interface MailDocument {
  _id: ObjectId
  to: string
  subject: string
  text: string
  attempts: number
  nextAttemptAt: Date
}

export interface CounterDocument {
  _id: string
  value: number
}

export interface LimitDocument {
  _id: string
  count: number
  expiresAt: Date
}

export interface JobLeaseDocument {
  _id: string
  owner: string
  until: Date
}

/**
 * What the shop knows about the events of Stripe: one document for live keys and one for test keys. Each part is written alone, and is missing
 * until it happened for the first time.
 */
export interface StripeStatusDocument {
  /** `live` or `test`, for the keys it is about. The version before had one for both, `webhook`. */
  _id: string
  /** The last event that the shop took. */
  accepted?: {
    at: Date
    /** Stripe's time of the newest event so far, which can be another one than the last: they arrive in any order. */
    eventCreated: Date
    type: string
    objectId: string | null
  }
  /** The last event with a valid signature that it did not take. */
  refused?: { at: Date; reason: WebhookRefusal; type: string }
  /** Everything that Stripe had until then was looked at. See `EventCatchUpService`. */
  caughtUpTo?: Date
  /** The first `caughtUpTo`. Of older events, nobody wrote down whether the webhook brought them. */
  watchedSince?: Date
  /** Stripe's time of the newest event that the webhook should have brought and did not. */
  missedAt?: Date
  /** When the last email about each problem was written, so that there is one a day. One for all could hide the only one that `away` gets. */
  alerted?: { thin?: Date; missed?: Date; away?: Date }
  /** The last payment of `StripeCheck` whose event the webhook brought. A part of its own, so that no other event writes over it. */
  check?: { paymentIntentId: string; at: Date }
}

export interface MigrationDocument {
  _id: string
  appliedAt: Date
}
