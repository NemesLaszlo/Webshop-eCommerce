import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { createLog, Database, SERVER, startMongo, StripeStandIn, WEBHOOK_SECRET } from './app.ts'
import { PAGES } from './pages.ts'
import { CONTROL_PORT, shopSettings, STORAGE_FOLDER } from './settings.ts'

/**
 * Runs the built shop for the tests, with an empty database and a stand-in for Stripe. The tests run in other processes, so they
 * reach the stand-in, and the emails that wait to be sent, through a small server of its own.
 */
const { uri } = await startMongo()
const mongoUri = new URL(uri)
mongoUri.pathname = '/e2e'
// Playwright shows what is written to stderr, and drops the rest.
const log = createLog({ logLevel: 'warn', isProduction: true }, process.stderr).child({ from: 'the control server of the tests' })
const { db } = await Database.connect(mongoUri.href, log)
await db.dropDatabase()
await db.collection('policyVersions').insertMany(PAGES)
await rm(STORAGE_FOLDER, { recursive: true, force: true })

const stripe = new StripeStandIn()
const stripeUrl = await stripe.start()
const settings = shopSettings(mongoUri.href, stripeUrl, WEBHOOK_SECRET)

const control = createServer((req, res) => {
  void (async () => {
    let text = ''
    for await (const chunk of req) text += String(chunk)
    if (req.method === 'POST' && req.url === '/disputes') {
      const { id, paymentId, status, details } = JSON.parse(text) as { id: string; paymentId: string; status: string; details?: Parameters<typeof stripe.setDispute>[3] }
      res.setHeader('content-type', 'application/json').end(JSON.stringify(stripe.setDispute(id, paymentId, status, details)))
      return
    }
    const { pathname, searchParams } = new URL(req.url ?? '', 'http://control')
    if (pathname === '/mails') {
      const start = performance.now()
      const mails = await db.collection('mails').find({ to: searchParams.get('to') ?? '' }, { projection: { _id: 0, text: 1 }, sort: { _id: -1 } }).toArray()
      const duration = Math.round(performance.now() - start)
      if (duration > 1_000) log.warn({ duration }, 'Reading the emails took long')
      res.setHeader('content-type', 'application/json').end(JSON.stringify(mails))
      return
    }
    const id = /^\/payments\/(\w+)$/.exec(req.url ?? '')?.[1] ?? ''
    if (req.method === 'POST') {
      const { status, error, refundStatus, isAlsoFailed } = JSON.parse(text) as { status?: Parameters<typeof stripe.setIntent>[1]; error?: string; refundStatus?: string; isAlsoFailed?: boolean }
      if (status) stripe.setIntent(id, status, error)
      if (refundStatus) {
        stripe.refundStatusOf.set(id, refundStatus)
        for (const refund of stripe.refunds.values()) if (refund.payment_intent === id && (isAlsoFailed || refund.status !== 'failed')) refund.status = refundStatus
      }
    }
    const answer = req.url === '/addresses' ? { mongoUri: mongoUri.href, stripeUrl } : { ...stripe.intents.get(id), refunds: [...stripe.refunds.values()].filter((refund) => refund.payment_intent === id) }
    res.setHeader('content-type', 'application/json').end(JSON.stringify(answer))
  })().catch((error: unknown) => res.writeHead(500).end(String(error)))
})
await new Promise<void>((resolve) => control.listen(CONTROL_PORT, '127.0.0.1', resolve))

// Only what a program needs to run, and none of the settings that a developer may have for the real shop.
const { PATH, SystemRoot } = process.env
const shop = spawn(process.execPath, ['--enable-source-maps', SERVER], { stdio: ['inherit', 'pipe', 'inherit'], env: { PATH, SystemRoot, ...settings } })
// Its log too, but not the emails: without a mail server, each of them fails.
createInterface({ input: shop.stdout }).on('line', (line) => { if (!line.includes('An email could not be sent')) console.error(line) })
shop.on('exit', (code) => process.exit(code ?? 1))
