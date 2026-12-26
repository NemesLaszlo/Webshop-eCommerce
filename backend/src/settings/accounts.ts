import { z } from 'zod'
import { lifetime, optional } from './values.ts'

/** How long somebody stays signed in, and how long the links in emails work. All in milliseconds. */
export const accountSettings = z.object({
  /** After the last visit. */
  SESSION_LIFETIME: optional(lifetime('1h', '365d').prefault('30d')),
  /** Of the link to set a new password. Whoever reads the email can take the account, so it is short. */
  RESET_LINK_LIFETIME: optional(lifetime('5m', '24h').prefault('1h')),
  /** Of the link that confirms an address, for a new customer or for a changed address. */
  EMAIL_LINK_LIFETIME: optional(lifetime('15m', '7d').prefault('24h')),
}).transform((values) => ({
  sessionLifetime: values.SESSION_LIFETIME,
  resetLinkLifetime: values.RESET_LINK_LIFETIME,
  emailLinkLifetime: values.EMAIL_LINK_LIFETIME,
}))
export type AccountSettings = z.output<typeof accountSettings>
