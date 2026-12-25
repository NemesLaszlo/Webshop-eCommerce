import type { ErrorCode } from '@webshop/shared'
import { ApiError } from '../api/client.ts'

/** The server counts everything that asks Stripe, for one minute at a time. */
export const TOO_MANY_PAYMENT_CALLS = 'That was a lot of tries in a short time. Please wait a minute, then try again.'

/** Says what an error of the server means on this page, where its own words are too general. Use it like `placeError`. */
export const reword = (messages: Partial<Record<ErrorCode, string>>) => (error: unknown): never => {
  const message = error instanceof ApiError && error.code !== 'offline' && messages[error.code]
  if (message) throw new ApiError(error.code, message, error.fields)
  throw error
}
