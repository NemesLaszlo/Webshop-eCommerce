import { CURRENCY_DECIMALS, parseMoney, type Currency } from '@webshop/shared'
import { z } from 'zod'

/** An amount as somebody types it, such as "129.99". It becomes a whole number of the smallest unit. */
export const moneyText = (currency: Currency) => z.string().transform((text, context) => {
  const amount = parseMoney(text, currency)
  if (amount !== null) return amount
  context.addIssue({ code: 'custom', message: CURRENCY_DECIMALS[currency] ? 'Write an amount such as 129.99.' : 'Write a whole amount such as 1299.' })
  return z.NEVER
})

export const wholeNumberText = z.string().trim().regex(/^\d{1,9}$/, 'Write a whole number.').transform(Number)
