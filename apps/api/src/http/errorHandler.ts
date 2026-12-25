import type { ErrorDTO } from '@webshop/contracts'
import type { ErrorRequestHandler } from 'express'
import { AppError, Errors } from '../errors.ts'
import type { Logger } from '../log.ts'

/** The last stop of every error: known ones are told to the caller, all others only to the log. */
export const createErrorHandler = (log: Logger): ErrorRequestHandler => (error: unknown, req, res, next) => {
  // The answer has begun, so the only thing left is to cut the connection.
  if (res.headersSent) return next(error)
  const known = toAppError(error)
  if (!known || known.status >= 500) log.error({ err: error, requestId: req.id }, 'A request failed')
  const { code, message, fields, status } = known ?? Errors.unhandled()
  const body: ErrorDTO = { code, message, ...(fields && { fields }), requestId: req.id as string }
  res.status(status).setHeader('Cache-Control', 'no-store').json(body)
}

function toAppError(error: unknown): AppError | null {
  if (error instanceof AppError) return error
  if (!(error instanceof Error)) return null
  // Express and its body parsers mark what is wrong with a request with a status, and the parsers also with a type.
  const { type, status } = error as { type?: unknown; status?: unknown }
  if (type === 'entity.parse.failed') return Errors.invalidInput({ '': ['The body is not valid JSON.'] })
  if (type === 'entity.too.large') return Errors.invalidInput({ '': ['The body is too large.'] })
  return typeof status === 'number' && status < 500 ? Errors.invalidInput({}) : null
}
