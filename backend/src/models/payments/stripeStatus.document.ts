import type { WebhookRefusal } from '@webshop/shared'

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
