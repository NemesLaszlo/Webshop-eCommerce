/**
 * Money is always a whole number of the smallest unit, such as cents. Fractions never appear, neither here nor in the database, so
 * sums are exact. Stripe counts the same way.
 */

/**
 * The currencies that the shop can use, with their number of decimals. Currencies where Stripe and the ISO standard disagree about
 * the decimals (ISK, UGX) are left out on purpose.
 */
export const CURRENCY_DECIMALS = {
  aud: 2, bgn: 2, cad: 2, chf: 2, czk: 2, dkk: 2, eur: 2, gbp: 2, huf: 2, jpy: 0, nok: 2, nzd: 2, pln: 2, ron: 2, sek: 2, usd: 2,
} as const
export type Currency = keyof typeof CURRENCY_DECIMALS
export const CURRENCIES = Object.keys(CURRENCY_DECIMALS) as [Currency, ...Currency[]]

const isCurrency = (currency: string): currency is Currency => Object.hasOwn(CURRENCY_DECIMALS, currency)

/** 12999 and 'eur' become "€129.99". It takes every currency, because the fee of Stripe can be in one that the shop cannot sell in. */
export function formatMoney(amount: number, currency: string, locale = 'en-US'): string {
  const decimals = isCurrency(currency)
    ? CURRENCY_DECIMALS[currency]
    : new Intl.NumberFormat(locale, { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  return new Intl.NumberFormat(locale, {
    style: 'currency', currency, minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  }).format(amount / 10 ** decimals)
}

/** 12999 and 'eur' become "129.99", for an input field. */
export function toDecimalText(amount: number, currency: Currency): string {
  return (amount / 10 ** CURRENCY_DECIMALS[currency]).toFixed(CURRENCY_DECIMALS[currency])
}

/** "129.99" or "129,99" become 12999. Anything that is not an amount of this currency becomes null. */
export function parseMoney(text: string, currency: Currency): number | null {
  const decimals = CURRENCY_DECIMALS[currency]
  const match = /^(\d{1,9})(?:[.,](\d+))?$/.exec(text.trim())
  if (!match) return null
  const [, whole = '', fraction = ''] = match
  if (fraction.length > decimals) return null
  // Put together as text: 1.15 * 100 is not 115 in floating point.
  return Number(whole + fraction.padEnd(decimals, '0'))
}

export interface PriceRules {
  shippingFee: number
  /** From this value of the goods on, shipping is free. Null: never. */
  freeShippingFrom: number | null
  taxPercent: number
}

export interface Totals {
  items: number
  shipping: number
  /** The tax that is already inside `total`. It is not added. */
  tax: number
  total: number
}

/** The only place where an order is added up. Prices and the shipping fee include tax, as consumer prices in the EU do. */
export function calculateTotals(lines: readonly { unitPrice: number; quantity: number }[], rules: PriceRules): Totals {
  const items = lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0)
  const isFree = lines.length === 0 || (rules.freeShippingFrom !== null && items >= rules.freeShippingFrom)
  const shipping = isFree ? 0 : rules.shippingFee
  const total = items + shipping
  const tax = Math.round((total * rules.taxPercent) / (100 + rules.taxPercent))
  return { items, shipping, tax, total }
}
