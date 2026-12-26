import { z } from 'zod'
import { onceRight, optional } from './values.ts'

/** Behind `whsec_`. The real ones have 32 characters or more. */
const MIN_WEBHOOK_SECRET = 24

/** One of the values from Stripe. Without them, nobody could pay. */
const fromStripe = (start: RegExp, message: string) => z.string(message).regex(start, message)
export const isLive = (key: string): boolean => key.includes('_live_')

export const stripeSettings = z.object({
  STRIPE_SECRET_KEY: fromStripe(/^(sk|rk|rkcs)_/, 'It is needed, and starts with sk_ or rk_.'),
  STRIPE_PUBLISHABLE_KEY: fromStripe(/^pk_/, 'It is needed, and starts with pk_.'),
  STRIPE_WEBHOOK_SECRET: fromStripe(/^whsec_/, 'It is needed, and starts with whsec_.'),
  /** A stand-in for Stripe in tests. `readConfig` refuses it for a shop that is online. */
  STRIPE_API_URL: optional(z.url('Write the whole address.').transform((text) => new URL(text)).optional()),
}).refine((values) => isLive(values.STRIPE_SECRET_KEY) === isLive(values.STRIPE_PUBLISHABLE_KEY), {
  path: ['STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY'], message: 'One is a live key and the other a test key.',
  when: onceRight('STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY'),
}).refine((values) => !isLive(values.STRIPE_SECRET_KEY) || values.STRIPE_WEBHOOK_SECRET.length >= 'whsec_'.length + MIN_WEBHOOK_SECRET, {
  // Whoever guesses it can send events. To try the shop with test keys, a made-up one is fine.
  path: ['STRIPE_WEBHOOK_SECRET'], message: 'With a live key, it must be the real one. It is in the Stripe Dashboard, at the webhook.',
  when: onceRight('STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'),
}).transform((values) => ({
  secretKey: values.STRIPE_SECRET_KEY,
  publishableKey: values.STRIPE_PUBLISHABLE_KEY,
  webhookSecret: values.STRIPE_WEBHOOK_SECRET,
  apiUrl: values.STRIPE_API_URL ?? null,
}))
export type StripeSettings = z.output<typeof stripeSettings>
