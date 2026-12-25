import type { ErrorCode } from '@webshop/shared'
import { ApiError, hasCode } from '../api/client.ts'

/** Moves an error of the server to the field that it is about. Use it as `call(…).catch(placeError({ 'account.email_taken': 'email' }))`. */
export const placeError = (places: Partial<Record<ErrorCode, string>>) => (error: unknown): never => {
  for (const [code, field] of Object.entries(places)) {
    // No text for the form as a whole, or the same sentence would stand there twice.
    if (hasCode(error, code as ErrorCode)) throw new ApiError(code as ErrorCode, '', { [field]: [(error as ApiError).message] })
  }
  throw error
}
