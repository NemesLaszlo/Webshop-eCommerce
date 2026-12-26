import type { ErrorCode } from '@webshop/shared'
import { ApiError, hasCode } from '../api/client.ts'

/**
 * These turn an error of the server into one that a form can show. Use them behind a call, as in
 * `call(…).catch(reword({ … })).catch(placeError({ 'account.wrong_password': 'password' }))`.
 */

/** The server counts everything that asks Stripe, for one minute at a time. */
export const TOO_MANY_PAYMENT_CALLS = 'Too many attempts. Please wait a minute, then try again.'

/** Says what an error means on this page, where its own words are too general. */
export const reword = (messages: Partial<Record<ErrorCode | 'offline', string>>) => (error: unknown): never => {
  const message = error instanceof ApiError && messages[error.code]
  if (message) throw new ApiError(error.code, message, error.fields)
  throw error
}

/** Moves an error to the field that it is about. */
export const placeError = (places: Partial<Record<ErrorCode, string>>) => (error: unknown): never => {
  for (const [code, field] of Object.entries(places)) {
    // No text for the form as a whole, or the same sentence would stand there twice.
    if (hasCode(error, code as ErrorCode)) throw new ApiError(code as ErrorCode, '', { [field]: [(error as ApiError).message] })
  }
  throw error
}

/** For a form that is only a part of what is sent: `shippingAddress.city` on the server is its field `city`. */
export const liftFields = (part: string) => (error: unknown): never => {
  if (!(error instanceof ApiError)) throw error
  const fields = Object.entries(error.fields).map(([name, messages]) => [name.startsWith(`${part}.`) ? name.slice(part.length + 1) : name, messages])
  throw new ApiError(error.code, error.message, Object.fromEntries(fields) as Record<string, string[]>)
}
