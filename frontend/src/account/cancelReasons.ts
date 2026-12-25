import type { CancelReason } from '@webshop/shared'

/** Why an order was cancelled, in words for the customer: short for the history, and as an answer to "what happened?". */
export const CANCEL_REASONS: Record<CancelReason, { short: string; text: string }> = {
  customer: { short: 'Cancelled by you', text: 'You cancelled it before it was paid.' },
  expired: { short: 'Cancelled, not paid in time', text: 'It was not paid in time, so the products went back into the shop.' },
  newCheckout: { short: 'Cancelled, new order started', text: 'You started another order before this one was paid.' },
  // Something about the payment that is no fault of the customer, and that they cannot do anything about.
  shop: { short: 'Cancelled by the shop', text: 'It could not be paid, so we cancelled it.' },
}
