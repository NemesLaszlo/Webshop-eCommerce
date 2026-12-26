import { CURRENCIES, CURRENCY_DECIMALS, MAX_AMOUNT, parseMoney, toDecimalText, type Currency } from '@webshop/shared'
import { z } from 'zod'

/** An empty value means "not set", because Docker Compose passes unset variables as empty text. */
const optional = <T extends z.ZodType>(schema: T) => z.preprocess((value) => (value === '' ? undefined : value), schema)

const environment = z.object({
  NODE_ENV: optional(z.enum(['development', 'test', 'production']).default('development')),
  PORT: optional(z.coerce.number().int().min(0).max(65_535).default(5000)),
  /** The address that customers open. Links in emails and the check for foreign origins use it. */
  PUBLIC_URL: optional(z.url({ protocol: /^https?$/ }).default('http://localhost:5173')),
  /** How many proxies stand in front of the server. Without the right number, every visitor seems to have the proxy's address. */
  TRUST_PROXY: optional(z.coerce.number().int().min(0).max(10).default(0)),
  LOG_LEVEL: optional(z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info')),

  /** Transactions need a replica set. One with a single member is enough. */
  MONGODB_URI: optional(z.string().regex(/^mongodb(\+srv)?:\/\//).default('mongodb://localhost:27017/webshop?replicaSet=rs0&directConnection=true')),

  STRIPE_SECRET_KEY: z.string().regex(/^(sk|rk|rkcs)_/, 'It starts with sk_ or rk_.'),
  STRIPE_PUBLISHABLE_KEY: z.string().regex(/^pk_/, 'It starts with pk_.'),
  STRIPE_WEBHOOK_SECRET: z.string().regex(/^whsec_/, 'It starts with whsec_.'),
  /** A stand-in for Stripe in tests. Refused in production. */
  STRIPE_API_URL: optional(z.url().optional()),

  SMTP_URL: optional(z.string().regex(/^smtps?:\/\//).default('smtp://localhost:1025')),
  MAIL_FROM: optional(z.string().default('Webshop <shop@example.com>')),

  SHOP_NAME: optional(z.string().max(60).default('Webshop')),
  SHOP_CURRENCY: optional(z.string().toLowerCase().pipe(z.enum(CURRENCIES)).default('eur')),
  /** Where the shop ships to, as ISO 3166-1 codes. */
  SHOP_COUNTRIES: optional(z.string().default('AT,CZ,DE,FR,HU,IT,NL,PL,RO,SI,SK')),
  SHOP_SHIPPING_FEE: optional(z.string().default('9.90')),
  SHOP_FREE_SHIPPING_FROM: optional(z.string().optional()),
  /** The tax that prices already include. */
  SHOP_TAX_PERCENT: optional(z.coerce.number().min(0).max(100).default(27)),
})

export interface Config {
  isProduction: boolean
  /** In production and at a real address, so that strangers can open it. */
  isOnline: boolean
  port: number
  publicUrl: URL
  trustProxy: number
  logLevel: string
  mongoUri: string
  stripe: { secretKey: string; publishableKey: string; webhookSecret: string; apiUrl: URL | null }
  mail: { smtpUrl: string; from: string }
  shop: {
    name: string
    currency: Currency
    countries: string[]
    shippingFee: number
    freeShippingFrom: number | null
    taxPercent: number
  }
}

/** Behind `whsec_`. The real ones have 32 characters or more. */
const MIN_WEBHOOK_SECRET = 24

const countryNames = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' })
/** UK and YU have a name too, but they only stand for a code that is valid today. */
const isCountry = (code: string): boolean =>
  /^[A-Z]{2}$/.test(code) && countryNames.of(code) !== undefined && new Intl.Locale(`und-${code}`).region === code

/** Reads and checks all settings at once, so that a wrong one stops the start and not the first order. */
export function readConfig(env: NodeJS.ProcessEnv): Config {
  const result = environment.safeParse(env)
  // Only names and messages: a value could be a secret.
  if (!result.success) {
    throw new Error(`Wrong settings:\n${result.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`).join('\n')}`)
  }
  const values = result.data
  const isProduction = values.NODE_ENV === 'production'
  const publicUrl = new URL(values.PUBLIC_URL)
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(publicUrl.hostname)
  const isLive = [values.STRIPE_SECRET_KEY, values.STRIPE_PUBLISHABLE_KEY].map((key) => key.includes('_live_'))

  if (publicUrl.href !== `${publicUrl.origin}/`) throw new Error('Wrong settings:\n  PUBLIC_URL: The shop needs a domain of its own, without a path or a user name.')
  if (isProduction && publicUrl.protocol !== 'https:' && !isLocal) throw new Error('Wrong settings:\n  PUBLIC_URL: It must start with https:// in production.')
  if (isProduction && values.STRIPE_API_URL && !isLocal) throw new Error('Wrong settings:\n  STRIPE_API_URL: It is only for tests.')
  if (isLive[0] !== isLive[1]) throw new Error('Wrong settings:\n  STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY: One is a live key and the other a test key.')
  // Whoever guesses it can send events. To try the shop with test keys, a made-up one is fine.
  if (isLive[0] && values.STRIPE_WEBHOOK_SECRET.length < 'whsec_'.length + MIN_WEBHOOK_SECRET) {
    throw new Error('Wrong settings:\n  STRIPE_WEBHOOK_SECRET: With a live key, it must be the real one. It is in the Stripe Dashboard, at the webhook.')
  }

  const amount = (name: 'SHOP_SHIPPING_FEE' | 'SHOP_FREE_SHIPPING_FROM', text: string) => {
    const value = parseMoney(text, values.SHOP_CURRENCY)
    if (value === null) {
      throw new Error(`Wrong settings:\n  ${name}: Write an amount with at most ${CURRENCY_DECIMALS[values.SHOP_CURRENCY]} decimals.`)
    }
    if (value > MAX_AMOUNT) {
      throw new Error(`Wrong settings:\n  ${name}: Write at most ${toDecimalText(MAX_AMOUNT, values.SHOP_CURRENCY)}. Stripe takes no payment above that.`)
    }
    return value
  }
  const countries = values.SHOP_COUNTRIES.split(',').map((code) => code.trim().toUpperCase()).filter(Boolean)
  if (countries.length === 0 || !countries.every(isCountry)) {
    throw new Error('Wrong settings:\n  SHOP_COUNTRIES: Write ISO codes with two letters and a comma between them, such as HU,AT. The United Kingdom is GB.')
  }

  return {
    isProduction,
    isOnline: isProduction && !isLocal,
    port: values.PORT,
    publicUrl,
    trustProxy: values.TRUST_PROXY,
    logLevel: values.LOG_LEVEL,
    mongoUri: values.MONGODB_URI,
    stripe: {
      secretKey: values.STRIPE_SECRET_KEY,
      publishableKey: values.STRIPE_PUBLISHABLE_KEY,
      webhookSecret: values.STRIPE_WEBHOOK_SECRET,
      apiUrl: values.STRIPE_API_URL ? new URL(values.STRIPE_API_URL) : null,
    },
    mail: { smtpUrl: values.SMTP_URL, from: values.MAIL_FROM },
    shop: {
      name: values.SHOP_NAME,
      currency: values.SHOP_CURRENCY,
      countries,
      shippingFee: amount('SHOP_SHIPPING_FEE', values.SHOP_SHIPPING_FEE),
      freeShippingFrom: values.SHOP_FREE_SHIPPING_FROM ? amount('SHOP_FREE_SHIPPING_FROM', values.SHOP_FREE_SHIPPING_FROM) : null,
      taxPercent: values.SHOP_TAX_PERCENT,
    },
  }
}
