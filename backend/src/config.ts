import { z } from 'zod'
import { accountSettings } from './settings/accounts.ts'
import { cacheSettings } from './settings/cache.ts'
import { limitSettings } from './settings/limits.ts'
import { mailSettings } from './settings/mail.ts'
import { pictureSettings } from './settings/pictures.ts'
import { serverSettings } from './settings/server.ts'
import { shopSettings } from './settings/shop.ts'
import { storageSettings } from './settings/storage.ts'
import { stripeSettings } from './settings/stripe.ts'
import { onceRight } from './settings/values.ts'

export type { AzureSettings, S3Settings, StorageSettings } from './settings/storage.ts'

/** Every topic has a file in `settings/`, and `.env.example` explains them in the same order. */
const settings = z.object({
  stripe: stripeSettings,
  mail: mailSettings,
  server: serverSettings,
  shop: shopSettings,
  storage: storageSettings,
  pictures: pictureSettings,
  accounts: accountSettings,
  limits: limitSettings,
  cache: cacheSettings,
}).refine(({ server, stripe }) => !(server.isOnline && stripe.apiUrl), {
  path: ['STRIPE_API_URL'], message: 'It is only for tests.', when: onceRight('server', 'stripe'),
}).transform(({ server, ...topics }) => ({ ...server, ...topics }))

export type Config = z.output<typeof settings>

/** Says what is wrong with the settings, one line for each. Never with a value, because it could be a secret. */
class SettingsError extends Error {}

/** Reads and checks all settings at once, so that a wrong one stops the start and not the first order. */
export function readConfig(env: NodeJS.ProcessEnv): Config {
  const result = settings.safeParse(Object.fromEntries(Object.keys(settings.in.shape).map((topic) => [topic, env])))
  if (!result.success) throw new SettingsError(`Wrong settings:\n${result.error.issues.map(({ path, message }) => `  ${String(path.at(-1))}: ${message}`).join('\n')}`)
  return result.data
}

/** The settings of this process, for a program that starts. With a wrong one it ends, and shows only what to change and not where in the code. */
export function readConfigOrExit(): Config {
  try {
    return readConfig(process.env)
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error
    console.error(error.message)
    process.exit(1)
  }
}
