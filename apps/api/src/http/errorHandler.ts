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
  // The body parsers of Express mark their errors with a type.
  const type = error instanceof Error && 'type' in error ? error.type : null
  if (type === 'entity.too.large') return Errors.imageTooLarge()
  if (type === 'entity.parse.failed' || type === 'encoding.unsupported' || type === 'charset.unsupported') return Errors.invalidInput({ '': ['The body is not valid JSON.'] })
  if (type === 'request.aborted' || error instanceof URIError) return Errors.invalidInput({})
  return null
}
