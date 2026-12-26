import type { CancelReason } from '@webshop/shared'

/** Why an order was cancelled, in words for the customer: short for the steps, and as an answer to "what happened?". */
export const CANCEL_TEXTS: Record<CancelReason, { short: string; text: string }> = {
  customer: { short: 'Canceled by you', text: 'You canceled it before it was paid.' },
  expired: { short: 'Canceled, not paid in time', text: 'It was not paid in time, so the products went back on sale.' },
  newCheckout: { short: 'Canceled, new order started', text: 'You started another order before this one was paid.' },
  // Stripe refused the payment, or too many tries failed. Which one it was is not told.
  shop: { short: 'Canceled by the shop', text: 'The payment did not work, so we canceled the order. You can order again.' },
}
