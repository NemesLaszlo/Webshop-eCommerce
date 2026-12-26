import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Ports that nothing else of this repository uses. */
const SHOP_PORT = 5280
export const CONTROL_PORT = 5281
export const SHOP_URL = `http://localhost:${SHOP_PORT}`
export const CONTROL_URL = `http://127.0.0.1:${CONTROL_PORT}`

/** The pictures of the shop. It is emptied before each run, like the database. */
export const STORAGE_FOLDER = join(tmpdir(), 'webshop-e2e-files')

/** The settings of the shop: those of production, but without a real key and without a mail server. */
export const shopSettings = (mongoUri: string, stripeUrl: string, webhookSecret: string) => ({
  NODE_ENV: 'production',
  PORT: String(SHOP_PORT),
  PUBLIC_URL: SHOP_URL,
  // As behind one proxy. So every test can be a visitor from another address, and the limits stay on.
  TRUST_PROXY: '1',
  LOG_LEVEL: 'error',
  MONGODB_URI: mongoUri,
  STORAGE_FOLDER,
  // The tests change products from a process of their own, and look at the pages right after it.
  CACHE_CATALOG_LIFETIME: '0s',
  STRIPE_API_URL: stripeUrl,
  STRIPE_SECRET_KEY: 'sk_test_stand_in',
  STRIPE_PUBLISHABLE_KEY: 'pk_test_stand_in',
  STRIPE_WEBHOOK_SECRET: webhookSecret,
  // Nothing listens there, so every email stays in the database, where the tests read it.
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1',
})
