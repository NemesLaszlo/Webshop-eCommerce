import { z } from 'zod'

/**
 * Every error that the API returns on purpose, with its HTTP status. Clients decide by the code, never by the message. A code that
 * was published once keeps its name and its meaning.
 */
export const ERROR_STATUS = {
  'generic.unhandled': 500,
  'generic.invalid_input': 400,
  'generic.not_found': 404,
  'generic.too_many_requests': 429,
  'generic.foreign_origin': 403,

  'account.not_signed_in': 401,
  'account.not_allowed': 403,
  'account.invalid_credentials': 401,
  'account.wrong_password': 400,
  'account.blocked': 403,
  /** Not sent any more, because it told strangers who has an account. */
  'account.email_taken': 409,
  'account.email_link_invalid': 400,
  'account.reset_link_invalid': 400,
  'account.last_admin': 409,

  'product.not_found': 404,
  'product.slug_taken': 409,
  'product.changed_meanwhile': 409,
  'product.not_available': 409,
  'product.insufficient_stock': 409,

  'image.not_found': 404,
  'image.not_readable': 400,
  'image.too_large': 413,

  'upload.not_found': 404,
  'upload.part_invalid': 400,
  'upload.incomplete': 409,

  'review.not_found': 404,
  'review.purchase_needed': 403,

  'order.not_found': 404,
  'order.total_changed': 409,
  'order.checkout_reused': 409,
  'order.wrong_status': 409,
  'order.country_not_served': 400,
  'order.too_many_unpaid': 429,
  /** The order names versions of Terms or Returns that are not the current ones. */
  'order.policies_changed': 409,

  'page.not_found': 404,
  'page.changed_meanwhile': 409,

  'payment.unavailable': 502,
  'payment.in_progress': 409,
  'payment.amount_too_small': 409,
  'refund.too_high': 409,
  /** The bank of the customer decides about the payment, and until then Stripe pays nothing back. */
  'refund.disputed': 409,
} as const satisfies Record<string, number>

export type ErrorCode = keyof typeof ERROR_STATUS

/** The body of every response with an error status. */
export const errorDTO = z.object({
  code: z.enum(Object.keys(ERROR_STATUS) as [ErrorCode, ...ErrorCode[]]),
  message: z.string(),
  /** With `generic.invalid_input`: the messages for each field, by its path. */
  fields: z.record(z.string(), z.array(z.string())).optional(),
  /** Finds the request in the log of the server. */
  requestId: z.string().optional(),
}).meta({ id: 'ErrorDTO' })
export type ErrorDTO = z.infer<typeof errorDTO>
