import type { RequestHandler } from 'express'
import { Errors } from '../errors.ts'

const READS = ['GET', 'HEAD', 'OPTIONS']

/**
 * Refuses requests that change something and were sent by another website, together with the SameSite cookie. Browsers always send
 * the origin with such a request, and a website cannot change it. Programs without a browser send none, and have no cookie that
 * somebody could abuse.
 */
export const createOriginCheck = (publicUrl: URL): RequestHandler => (req, _res, next) => {
  const { origin } = req.headers
  next(READS.includes(req.method) || origin === undefined || origin === publicUrl.origin ? undefined : Errors.foreignOrigin())
}
