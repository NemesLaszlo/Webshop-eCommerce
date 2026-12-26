import { Router, raw } from 'express'
import type { Logger } from '../log.ts'
import type { Services } from '../services.ts'

/**
 * Where Stripe reports what happened. The signature is made over the exact bytes, so this comes before the JSON parser. An error
 * answers 500, and Stripe sends the event again later, for up to three days. What arrived is remembered, so that somebody notices when nothing does.
 */
export function createWebhookRouter({ alerts, gateway, payments, stripeStatus }: Services, log: Logger): Router {
  const router = Router()
  router.post('/api/webhooks/stripe', raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
    const signature = req.headers['stripe-signature']
    const event = Buffer.isBuffer(req.body) && typeof signature === 'string' ? gateway.readEvent(req.body, signature) : null
    if (!event) {
      log.warn({ ip: req.ip }, 'A webhook call without a valid signature was refused. If it came from Stripe, STRIPE_WEBHOOK_SECRET is wrong')
      res.status(400).end()
      return
    }
    if (event.object === 'v2.core.event') {
      log.warn({ eventId: event.id, type: event.type }, 'A thin event of Stripe was refused. Make the webhook endpoint again, with the payload style Snapshot')
      await stripeStatus.refuse('thin', event.type)
      await alerts.aboutEvents({ kind: 'thin' })
      // Not 200, or Stripe would believe that all is well. This way its list of tries shows it too.
      res.status(400).end()
      return
    }
    log.info({ eventId: event.id, type: event.type }, 'Stripe event')
    try {
      await payments.handleEvent(event)
    } catch (error) {
      // When this fails too, the first error is the one that matters.
      await stripeStatus.refuse('failed', event.type).catch((problem: unknown) => log.error({ err: problem }, 'It could not be written down that an event failed'))
      throw error
    }
    await stripeStatus.accept(event)
    res.status(200).end()
  })
  return router
}
