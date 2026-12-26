import { z } from 'zod'
import { onceRight, optional, wholeNumber } from './values.ts'

/** Only this computer reaches it, so Stripe does not. */
export const isLocal = (url: URL): boolean => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)

/** Where the shop runs and how it is reached. */
export const serverSettings = z.object({
  NODE_ENV: optional(z.enum(['development', 'test', 'production'], 'Write development, test or production.').default('development')),
  PORT: optional(wholeNumber(0, 65_535).prefault('5000')),
  /** The address that customers open. Links in emails and the check for foreign origins use it. */
  PUBLIC_URL: optional(
    z.url({ protocol: /^https?$/, error: 'Write the whole address, such as https://shop.example.com.' })
      .transform((text) => new URL(text))
      .refine((url) => url.href === `${url.origin}/`, 'The shop needs a domain of its own, without a path or a user name.')
      .prefault('http://localhost:5173'),
  ),
  /** How many proxies stand in front of the server. Without the right number, every visitor seems to have the proxy's address. */
  TRUST_PROXY: optional(wholeNumber(0, 10).prefault('0')),
  LOG_LEVEL: optional(z.enum(['debug', 'info', 'warn', 'error', 'silent'], 'Write debug, info, warn, error or silent.').default('info')),
  /** Transactions need a replica set. One with a single member is enough. */
  MONGODB_URI: optional(
    z.string().regex(/^mongodb(\+srv)?:\/\//, 'It starts with mongodb:// or mongodb+srv://.')
      .default('mongodb://localhost:27017/webshop?replicaSet=rs0&directConnection=true'),
  ),
}).refine(({ NODE_ENV, PUBLIC_URL }) => NODE_ENV !== 'production' || PUBLIC_URL.protocol === 'https:' || isLocal(PUBLIC_URL), {
  path: ['PUBLIC_URL'], message: 'It must start with https:// in production.', when: onceRight('NODE_ENV', 'PUBLIC_URL'),
}).transform((values) => {
  const isProduction = values.NODE_ENV === 'production'
  return {
    isProduction,
    /** In production and at a real address, so that strangers can open it. */
    isOnline: isProduction && !isLocal(values.PUBLIC_URL),
    port: values.PORT,
    publicUrl: values.PUBLIC_URL,
    trustProxy: values.TRUST_PROXY,
    logLevel: values.LOG_LEVEL,
    mongoUri: values.MONGODB_URI,
  }
})
