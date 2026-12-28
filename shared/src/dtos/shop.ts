import { z } from 'zod'
import { amountSchema } from '../common.ts'
import { CURRENCIES } from '../money.ts'

export const shopConfigDTO = z.object({
  name: z.string(),
  currency: z.enum(CURRENCIES),
  countries: z.array(z.string()),
  shippingFee: amountSchema,
  freeShippingFrom: amountSchema.nullable(),
  taxPercent: z.number(),
  /** After so many full calendar years, the name and the address disappear from the orders of a deleted account. */
  keepOrderDataYears: z.int(),
  /** How long the goods are held for somebody who has not paid. */
  reservationMinutes: z.int(),
  /** With this many pieces or fewer, a product is running out. */
  lowStock: z.int(),
  /** How long the link to set a new password works. `toDurationText` makes words of it. */
  resetLinkMinutes: z.int(),
  /** The same for the link to confirm an email address. */
  emailLinkMinutes: z.int(),
  /** How many emails with a link to confirm an address one mailbox gets at most, and in what time. */
  mailboxLimit: z.object({ count: z.int(), minutes: z.int() }),
  /** The largest file of a picture. One MB is 1024 × 1024 bytes. */
  pictureMaxMb: z.int(),
  /** The largest picture. One megapixel is a million pixels. */
  pictureMaxMegapixels: z.int(),
  picturesPerProduct: z.int(),
  stripePublishableKey: z.string(),
}).meta({ id: 'ShopConfigDTO' })
export type ShopConfigDTO = z.infer<typeof shopConfigDTO>
