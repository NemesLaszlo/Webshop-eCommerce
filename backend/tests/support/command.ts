import { spawn } from 'node:child_process'
import { join } from 'node:path'
import type { TestShop } from './shop.ts'
import { WEBHOOK_SECRET } from './stripeStandIn.ts'

/** Runs `cli.ts` as somebody does, with the database and the keys of the test shop. */
export async function runCommand({ config, folder }: TestShop, args: string[]): Promise<{ code: unknown; text: string }> {
  const child = spawn(process.execPath, [join(import.meta.dirname, '../../src/cli.ts'), ...args], {
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: 'test', MONGODB_URI: config.mongoUri, STRIPE_API_URL: config.stripe.apiUrl?.href,
      STRIPE_SECRET_KEY: config.stripe.secretKey, STRIPE_PUBLISHABLE_KEY: config.stripe.publishableKey, STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET, STORAGE_FOLDER: folder,
    },
  })
  let text = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { text += String(data) })
  const code = await new Promise((resolve) => child.once('close', resolve))
  return { code, text }
}
