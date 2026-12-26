import { CURRENCIES, CURRENCY_DECIMALS, emailSchema, MAX_AMOUNT, parseMoney, toDecimalText } from '@webshop/shared'
import { z } from 'zod'
import { optional, wholeNumber } from './values.ts'

const countryNames = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' })
/** UK and YU have a name too, but they only stand for a code that is valid today. */
const isCountry = (code: string): boolean =>
  /^[A-Z]{2}$/.test(code) && countryNames.of(code) !== undefined && new Intl.Locale(`und-${code}`).region === code

/** Apart from the others, because an amount can only be read once the currency is right. */
const prices = z.object({
  SHOP_CURRENCY: optional(z.string().toLowerCase().pipe(z.enum(CURRENCIES, `Write one of ${CURRENCIES.join(', ')}.`)).default('eur')),
  SHOP_SHIPPING_FEE: optional(z.string().default('9.90')),
  SHOP_FREE_SHIPPING_FROM: optional(z.string().optional()),
}).transform(({ SHOP_CURRENCY: currency, SHOP_SHIPPING_FEE: fee, SHOP_FREE_SHIPPING_FROM: freeFrom }, context) => {
  const amount = (name: string, text: string): number => {
    const value = parseMoney(text, currency)
    if (value !== null && value <= MAX_AMOUNT) return value
    const message = value === null
      ? `Write an amount with at most ${CURRENCY_DECIMALS[currency]} decimals.`
      : `Write at most ${toDecimalText(MAX_AMOUNT, currency)}. Stripe takes no payment above that.`
    context.addIssue({ code: 'custom', path: [name], message })
    return z.NEVER
  }
  return {
    currency,
    shippingFee: amount('SHOP_SHIPPING_FEE', fee),
    freeShippingFrom: freeFrom === undefined ? null : amount('SHOP_FREE_SHIPPING_FROM', freeFrom),
  }
})

const others = z.object({
  SHOP_NAME: optional(z.string().max(60, 'Write at most 60 characters.').default('Webshop')),
  /** Where the shop ships to, as ISO 3166-1 codes. */
  SHOP_COUNTRIES: optional(
    z.string().transform((text) => text.split(',').map((code) => code.trim().toUpperCase()).filter(Boolean))
      .refine((codes) => codes.length > 0 && codes.every(isCountry), 'Write ISO codes with two letters and a comma between them, such as HU,AT. The United Kingdom is GB.')
      .prefault('AT,CZ,DE,FR,HU,IT,NL,PL,RO,SI,SK'),
  ),
  /** The tax that prices already include. */
  SHOP_TAX_PERCENT: optional(z.string().transform(Number).refine((value) => value >= 0 && value <= 100, 'Write a number from 0 to 100.').prefault('27')),
  /** How many full calendar years orders of deleted accounts keep the name and the address. See `OldOrderService`. */
  SHOP_KEEP_ORDER_DATA_YEARS: optional(wholeNumber(1, 100).prefault('8')),
  /**
   * How long the goods are held for somebody who has not paid. Not longer, for two reasons. A customer is refused after ten orders in a
   * day that were not paid (`OrderService`): from 144 minutes on, ten do not fit into a day, and one free account could hold goods
   * without end. And Stripe forgets the key of a payment after 24 hours, so the goods must be free long before.
   */
  SHOP_RESERVATION_MINUTES: optional(wholeNumber(5, 120).prefault('30')),
  /** With this many pieces or fewer, a product is running out. With 0, only those that are sold out. */
  SHOP_LOW_STOCK: optional(wholeNumber(0, 1_000).prefault('5')),
  /** Whoever looks after the shop. Gets an email when money needs a person. See `AlertService`. */
  SHOP_ALERT_EMAIL: optional(
    z.string().refine((text) => emailSchema.safeParse(text).success, 'Write one email address, such as you@example.com.').transform((text) => text.trim()).optional(),
  ),
}).transform((values) => ({
  name: values.SHOP_NAME,
  countries: values.SHOP_COUNTRIES,
  taxPercent: values.SHOP_TAX_PERCENT,
  keepOrderDataYears: values.SHOP_KEEP_ORDER_DATA_YEARS,
  reservationMinutes: values.SHOP_RESERVATION_MINUTES,
  lowStock: values.SHOP_LOW_STOCK,
  alertEmail: values.SHOP_ALERT_EMAIL ?? null,
}))

export const shopSettings = prices.and(others)
export type ShopSettings = z.output<typeof shopSettings>
