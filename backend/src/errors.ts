import { ERROR_STATUS, type ErrorCode } from '@webshop/shared'

/** An error that the caller is told about. Everything else that is thrown becomes `generic.unhandled` without details. */
export class AppError extends Error {
  readonly code: ErrorCode
  readonly fields: Record<string, string[]> | undefined

  constructor(code: ErrorCode, message: string, options: { fields?: Record<string, string[]>; cause?: unknown } = {}) {
    super(message, { cause: options.cause })
    this.name = 'AppError'
    this.code = code
    this.fields = options.fields
  }

  get status(): number {
    return ERROR_STATUS[this.code]
  }
}

/** Every error that the shop raises, so that one code always has the same message. */
export const Errors = {
  unhandled: () => new AppError('generic.unhandled', 'Something went wrong. Please try again.'),
  invalidInput: (fields: Record<string, string[]>) => new AppError('generic.invalid_input', 'Some of the input is not valid.', { fields }),
  notFound: () => new AppError('generic.not_found', 'There is nothing at this address.'),
  tooManyRequests: () => new AppError('generic.too_many_requests', 'Too many attempts. Please wait a while, then try again.'),
  foreignOrigin: () => new AppError('generic.foreign_origin', 'This request came from another website.'),

  notSignedIn: () => new AppError('account.not_signed_in', 'Please sign in.'),
  notAllowed: () => new AppError('account.not_allowed', 'Your account may not do this.'),
  invalidCredentials: () => new AppError('account.invalid_credentials', 'The email address or the password is wrong.'),
  wrongPassword: () => new AppError('account.wrong_password', 'The password is wrong.'),
  accountBlocked: () => new AppError('account.blocked', 'This account is blocked.'),
  emailLinkInvalid: () => new AppError('account.email_link_invalid', 'This link does not work any more. Please ask for a new one.'),
  resetLinkInvalid: () => new AppError('account.reset_link_invalid', 'This link was used already or is too old. Please ask for a new one.'),
  lastAdmin: () => new AppError('account.last_admin', 'The shop needs at least one admin who can sign in.'),

  productNotFound: () => new AppError('product.not_found', 'This product does not exist.'),
  slugTaken: () => new AppError('product.slug_taken', 'Another product has this address already.'),
  productChanged: () => new AppError('product.changed_meanwhile', 'Somebody else changed this product. Load it again before you save.'),
  productNotAvailable: () => new AppError('product.not_available', 'A product in your cart is no longer sold.'),
  insufficientStock: (name: string) => new AppError('product.insufficient_stock', `There are not enough pieces of "${name}".`),

  imageNotFound: () => new AppError('image.not_found', 'This picture does not exist.'),
  imageNotReadable: (cause?: unknown) => new AppError('image.not_readable', 'This file is not a picture that can be used. Use JPEG, PNG or WebP.', { cause }),
  imageTooLarge: () => new AppError('image.too_large', 'The picture is too large.'),

  uploadNotFound: () => new AppError('upload.not_found', 'This upload does not exist any more. Please start again.'),
  uploadPartInvalid: () => new AppError('upload.part_invalid', 'This part does not belong to the upload, or not all of it has arrived.'),
  uploadIncomplete: () => new AppError('upload.incomplete', 'A part of this picture is missing. Please start again.'),

  reviewNotFound: () => new AppError('review.not_found', 'This review does not exist.'),
  purchaseNeeded: () => new AppError('review.purchase_needed', 'Only customers who bought this product can review it.'),

  orderNotFound: () => new AppError('order.not_found', 'This order does not exist.'),
  totalChanged: () => new AppError('order.total_changed', 'A price has changed. Please check your cart again.'),
  checkoutReused: () => new AppError('order.checkout_reused', 'This checkout was already used for another order.'),
  orderWrongStatus: (message = 'The order is no longer in a state where this is possible.') => new AppError('order.wrong_status', message),
  countryNotServed: () => new AppError('order.country_not_served', 'We do not ship to this country.'),
  tooManyUnpaid: () => new AppError(
    'order.too_many_unpaid', 'Too many of your orders from the last 24 hours were never paid. Please try again tomorrow. Your cart stays as it is.',
  ),

  policiesChanged: () => new AppError('order.policies_changed', 'Our terms have changed. Please read them and continue.'),

  pageNotFound: () => new AppError('page.not_found', 'This page does not exist.'),
  pageChanged: () => new AppError('page.changed_meanwhile', 'Somebody else changed this page. Load it again before you publish.'),

  /** The cause is for the log. It shows only errors, so a text becomes one. */
  paymentUnavailable: (cause?: unknown) =>
    new AppError('payment.unavailable', 'The payment service does not answer. Please try again in a minute.', { cause: typeof cause === 'string' ? new Error(cause) : cause }),
  paymentInProgress: () => new AppError('payment.in_progress', 'The bank is still working on this payment.'),
  amountTooSmall: () => new AppError('payment.amount_too_small', 'The total is too small to be paid online. Please add something to your cart.'),
  refundTooHigh: () => new AppError('refund.too_high', 'This is more than what is left of the payment.'),
  refundDisputed: () => new AppError(
    'refund.disputed', 'The customer disputes this payment, and their bank decides about it. Nothing can be paid back before that.',
  ),
}
