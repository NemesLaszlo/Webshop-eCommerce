import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { MongoClient } from 'mongodb'
import { startMongo } from '../../../backend/tests/support/mongo.ts'
import { StripeStandIn, WEBHOOK_SECRET } from '../../../backend/tests/support/stripeStandIn.ts'
import { SERVER } from './app.ts'
import { CONTROL_PORT, shopSettings } from './settings.ts'

/**
 * Runs the built shop for the tests, with an empty database and a stand-in for Stripe. The tests run in other processes, so they
 * reach the stand-in through a small server of its own.
 */
const { uri } = await startMongo()
const mongoUri = new URL(uri)
mongoUri.pathname = '/e2e'
const client = await new MongoClient(mongoUri.href).connect()
await client.db().dropDatabase()
await client.close()

const stripe = new StripeStandIn()
const settings = shopSettings(mongoUri.href, await stripe.start(), WEBHOOK_SECRET)

const control = createServer((req, res) => {
  void (async () => {
    let text = ''
    for await (const chunk of req) text += String(chunk)
    const id = /^\/payments\/(\w+)$/.exec(req.url ?? '')?.[1] ?? ''
    if (req.method === 'POST') {
      const { status, error } = JSON.parse(text) as { status: Parameters<typeof stripe.setIntent>[1]; error?: string }
      stripe.setIntent(id, status, error)
    }
    const answer = req.url === '/database' ? { uri: mongoUri.href } : { ...stripe.intents.get(id), refunds: [...stripe.refunds.values()].filter((refund) => refund.payment_intent === id) }
    res.setHeader('content-type', 'application/json').end(JSON.stringify(answer))
  })().catch((error: unknown) => res.writeHead(500).end(String(error)))
})
await new Promise<void>((resolve) => control.listen(CONTROL_PORT, '127.0.0.1', resolve))

// Only what a program needs to run, and none of the settings that a developer may have for the real shop.
const { PATH, SystemRoot } = process.env
const shop = spawn(process.execPath, ['--enable-source-maps', SERVER], { stdio: 'inherit', env: { PATH, SystemRoot, ...settings } })
shop.on('exit', (code) => process.exit(code ?? 1))
