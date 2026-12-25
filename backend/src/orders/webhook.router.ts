import { Router, raw } from 'express'
import type { Logger } from '../log.ts'
import type { Services } from '../services.ts'

/**
 * Where Stripe reports what happened. The signature is made over the exact bytes, so this comes before the JSON parser. An error
 * answers 500, and Stripe sends the event again later, for up to three days.
 */
export function createWebhookRouter({ gateway, payments }: Services, log: Logger): Router {
  const router = Router()
  router.post('/api/webhooks/stripe', raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
    const signature = req.headers['stripe-signature']
    const event = Buffer.isBuffer(req.body) && typeof signature === 'string' ? gateway.readEvent(req.body, signature) : null
    if (!event) {
      log.warn({ ip: req.ip }, 'A webhook call without a valid signature was refused. If it came from Stripe, STRIPE_WEBHOOK_SECRET is wrong')
      res.status(400).end()
      return
    }
    log.info({ eventId: event.id, type: event.type }, 'Stripe event')
    await payments.handleEvent(event)
    res.status(200).end()
  })
  return router
}
