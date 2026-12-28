import type { Access, Endpoint, HandlerInput, ResponseOf } from '@webshop/shared'
import { Router, type Request, type Response } from 'express'
import type { z } from 'zod'
import { Errors } from '../errors.ts'
import type { SignedInUser } from '../services/accounts/session.service.ts'
import { toNetwork } from '../services/limits/rateLimiter.ts'

/** What a handler knows about its caller. */
export interface Caller<A extends Access> {
  /** Null is only possible where visitors are allowed. */
  user: A extends 'public' ? SignedInUser | null : SignedInUser
  /** For the limits. Of an IPv6 address it is only the network. */
  ip: string
  req: Request
  res: Response
}

type Handler<E extends Endpoint> = (input: HandlerInput<E>, caller: Caller<E['access']>) => Promise<ResponseOf<E>>

/**
 * Connects the endpoints of `@webshop/shared` with their handlers. Every endpoint states who may call it, so none can be left
 * open by mistake. Input is checked before the handler runs, and the answer is cut down to what the contract promises.
 */
export class ApiRouter {
  readonly router = Router()

  handle<E extends Endpoint>(endpoint: E, handler: Handler<E>): void {
    this.router[endpoint.method](endpoint.path, async (req: Request, res: Response) => {
      const user = req.user ?? null
      if (endpoint.access !== 'public' && !user) throw Errors.notSignedIn()
      if (endpoint.access === 'admin' && user?.role !== 'admin') throw Errors.notAllowed()

      const input = {
        params: parse(endpoint.params, req.params),
        query: parse(endpoint.query, req.query),
        body: parse(endpoint.body, req.body ?? {}),
      } as HandlerInput<E>
      const result = await handler(input, { user, ip: toNetwork(req.ip ?? ''), req, res } as Caller<E['access']>)

      // Answers depend on who asks, so no cache on the way may keep them.
      res.setHeader('Cache-Control', 'no-store')
      if (endpoint.response) res.json(endpoint.response.parse(result))
      else res.status(204).end()
    })
  }
}

function parse(schema: z.ZodType | undefined, value: unknown): unknown {
  if (!schema) return undefined
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const fields: Record<string, string[]> = {}
  for (const issue of result.error.issues) (fields[issue.path.join('.')] ??= []).push(issue.message)
  throw Errors.invalidInput(fields)
}
