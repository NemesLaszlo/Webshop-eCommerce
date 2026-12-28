import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { api } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { createLog } from '../../src/log.ts'
import { blockDemoAccounts, DEMO_PASSWORD, DEMO_PEOPLE } from '../../src/services/accounts/demoAccounts.ts'
import { hashPassword } from '../../src/services/accounts/password.ts'
import { PASSWORD, TestShop } from '../support/shop.ts'

let shop: TestShop
let passwordHash: string
beforeAll(async () => {
  shop = await TestShop.open()
  passwordHash = await hashPassword(DEMO_PASSWORD)
})
afterAll(() => shop[Symbol.asyncDispose]())

const [admin, anna] = DEMO_PEOPLE
beforeEach(async () => {
  await shop.database.users.deleteMany({})
  await shop.database.sessions.deleteMany({})
  await shop.database.users.insertMany(DEMO_PEOPLE.map((person) => ({
    ...person, _id: new ObjectId(), passwordHash, isBlocked: false, lockCount: 0, createdAt: new Date(),
  })))
})
const isBlocked = async (email: string) => (await shop.database.users.findOne({ email }))?.isBlocked

const start = async (isOnline: boolean) => {
  const lines: string[] = []
  const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line) => void lines.push(line) })
  await blockDemoAccounts({ database: shop.database, isOnline, sessions: shop.services.sessions, log })
  return lines
}

it('are blocked and signed out as soon as the shop is online, with a hint in the log', async () => {
  const client = shop.visitor()
  await client.call(api.account.login, { body: { email: admin.email, password: DEMO_PASSWORD } })
  expect((await client.call(api.account.session, {})).data.user).toMatchObject({ role: 'admin' })
  const lines = await start(true)
  expect((await client.call(api.account.session, {})).data.user).toBeNull()
  expect((await shop.visitor().call(api.account.login, { body: { email: admin.email, password: DEMO_PASSWORD } })).error?.code).toBe('account.blocked')
  expect(await shop.database.sessions.countDocuments()).toBe(0)

  expect(lines.map((line) => JSON.parse(line) as object)).toMatchObject([{ level: 40, count: 2, msg: expect.stringContaining('cli.js admin <email>') as string }])
  expect(lines.join('')).not.toContain('example.com')
  // They are blocked already.
  expect(await start(true)).toEqual([])
})

it('are also found when an admin has only changed the address', async () => {
  await shop.database.users.updateOne({ email: admin.email }, { $set: { email: 'owner@shop.example' } })
  const other = { _id: new ObjectId(), name: 'Admin', email: 'other@shop.example', role: 'admin' as const, isBlocked: false, lockCount: 0, createdAt: new Date() }
  await shop.database.users.insertOne({ ...other, passwordHash: await hashPassword(PASSWORD) })
  await start(true)
  expect([await isBlocked('owner@shop.example'), await isBlocked(other.email)]).toEqual([true, false])
})

it('stay when their owner has set another password', async () => {
  await shop.database.users.updateOne({ email: anna.email }, { $set: { passwordHash: await hashPassword(PASSWORD) } })
  await start(true)
  expect([await isBlocked(admin.email), await isBlocked(anna.email)]).toEqual([true, false])
})

it('stay in a shop that is only for trying', async () => {
  expect(await start(false)).toEqual([])
  expect(await isBlocked(admin.email)).toBe(false)
})

it('are blocked by the server before it opens', { timeout: 30_000 }, async () => {
  const server = spawn(process.execPath, [join(import.meta.dirname, '../../src/main.ts')], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: 'production', PORT: '0', PUBLIC_URL: 'https://shop.example',
      MONGODB_URI: shop.config.mongoUri, SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', STORAGE_FOLDER: shop.folder,
      STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_PUBLISHABLE_KEY: 'pk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec_1',
    },
  })
  try {
    const messages: string[] = []
    for await (const line of createInterface(server.stdout)) {
      messages.push((JSON.parse(line) as { msg: string }).msg)
      if (line.includes('The shop is open')) break
    }
    expect(messages).toEqual([
      expect.stringContaining('Emails go to 127.0.0.1'), expect.stringContaining('TRUST_PROXY'),
      expect.stringContaining('Accounts with the password of the demo were blocked'), 'The shop is open',
    ])
    expect(await isBlocked(admin.email)).toBe(true)
  } finally {
    // One that has ended already never reports it again.
    if (server.exitCode === null && server.signalCode === null) {
      const closed = new Promise((resolve) => server.once('exit', resolve))
      server.kill()
      await closed
    }
  }
})
