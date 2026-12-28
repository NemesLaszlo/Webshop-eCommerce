import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { api } from '@webshop/shared'
import { ObjectId, type CommandStartedEvent } from 'mongodb'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/app.ts'
import { createLog } from '../../src/log.ts'
import { blockDemoAccounts, DEMO_PASSWORD } from '../../src/services/accounts/demoAccounts.ts'
import { hashPassword } from '../../src/services/accounts/password.ts'
import { hashToken } from '../../src/services/accounts/token.ts'
import { PASSWORD, TestShop, type TestClient } from '../support/shop.ts'

let shop: TestShop
beforeAll(async () => {
  shop = await TestShop.open({ TRUST_PROXY: '1' })
})
afterAll(() => shop[Symbol.asyncDispose]())
beforeEach(() => shop.database.limits.deleteMany({}))
afterEach(() => vi.restoreAllMocks())

const NEW_PASSWORD = 'a completely new one'
let count = 0
const freeAddress = () => `free${++count}@example.com`

const ask = (email: string, headers = {}) => shop.visitor().call(api.account.register, { body: { email } }, headers)
/** Asks for a link and returns its token. */
const linkTo = async (email: string) => {
  expect(await ask(email)).toMatchObject({ status: 204, error: null })
  return shop.tokenTo(email)
}
const read = (token: string) => shop.visitor().call(api.account.readEmailLink, { body: { token } })
const register = (token: string, client = shop.visitor(), name = 'Eve') =>
  client.call(api.account.confirmRegistration, { body: { token, name, password: PASSWORD } })
const change = (client: TestClient, email: string, name = 'Anna Kiss') => client.call(api.account.updateProfile, { body: { name, email, password: PASSWORD } })
/** Asks for another address and returns the token that was sent there. */
const linkToChange = async (client: TestClient, email: string) => {
  expect((await change(client, email)).status).toBe(200)
  return shop.tokenTo(email)
}
const confirm = (token: string, password = PASSWORD) => shop.visitor().call(api.account.confirmEmail, { body: { token, password } })
const block = async (id: string, isBlocked = true) =>
  (await shop.admin()).call(api.admin.updateUser, { params: { id }, body: { isBlocked } })
const blockedCustomer = async () => {
  const customer = await shop.customer()
  await block(customer.id)
  return customer
}
/** As the version before made accounts. */
const insertAccount = async (email: string) => {
  const user = {
    _id: new ObjectId(), name: 'Old', email, passwordHash: await hashPassword(PASSWORD), role: 'customer' as const, isBlocked: false, lockCount: 0, createdAt: new Date(),
  }
  await shop.database.users.insertOne(user)
  return user
}
/** Does something at the last moment: after a link was found, and before it is used. */
const beforeUse = (work: () => Promise<unknown>) => {
  const { emailLinks } = shop.services
  const use = emailLinks.use.bind(emailLinks)
  vi.spyOn(emailLinks, 'use').mockImplementationOnce(async (...args) => {
    await work()
    return use(...args)
  })
}
const accountsWith = (email: string) => shop.database.users.countDocuments({ email })

/** What the shop asked the database for meanwhile, in its order: `insert mails`, for example. The profiler of MongoDB can leave something out under load. */
const watchDatabase = async (work: () => Promise<unknown>): Promise<string[]> => {
  const { db } = shop.database
  const commands: string[] = []
  const note = ({ databaseName, commandName, command }: CommandStartedEvent) => {
    // The first field of a command names it, and the collection.
    if (databaseName === db.databaseName) commands.push(`${commandName} ${String(command[commandName])}`)
  }
  db.client.on('commandStarted', note)
  try {
    await work()
  } finally {
    db.client.off('commandStarted', note)
  }
  return commands
}

describe('a new customer', () => {
  it('gets a link, and has an account and a session only after opening it', async () => {
    const [email, client] = [freeAddress(), shop.visitor()]
    expect(await client.call(api.account.register, { body: { email: ` ${email.toUpperCase()}` } })).toEqual({ status: 204, data: undefined, error: null })
    expect(await shop.mailsTo(email)).toEqual(['Confirm your email address – Webshop'])
    expect([client.cookie, await accountsWith(email)]).toEqual(['', 0])

    const token = await shop.tokenTo(email)
    const mail = await shop.database.mails.findOne({ to: email })
    expect(mail?.text).toContain(`${shop.config.publicUrl.href}register/confirm#${token}\n`)
    // Reading does not use it up.
    for (let i = 0; i < 2; i++) expect((await read(token)).data).toEqual({ email, isNew: true })
    expect((await register(token, client)).data).toMatchObject({ name: 'Eve', email, role: 'customer' })
    expect((await client.call(api.account.session, {})).data.user).toMatchObject({ email })
    expect((await shop.visitor().call(api.account.login, { body: { email, password: PASSWORD } })).status).toBe(200)
  })

  it('leaves only the hash of the token, and that for a day', async () => {
    const email = freeAddress()
    const token = await linkTo(email)
    const links = await shop.database.emailLinks.find({ email }).toArray()
    expect(links).toMatchObject([{ _id: hashToken(token), userId: null }])
    expect(JSON.stringify(links)).not.toContain(token)
    expect((links[0]?.expiresAt.getTime() ?? 0) - Date.now()).toBeGreaterThan(23.9 * 60 * 60_000)
    expect((links[0]?.expiresAt.getTime() ?? 0) - Date.now()).toBeLessThanOrEqual(24 * 60 * 60_000)
  })

  it('cannot be told from a customer or a blocked one by the answer, nor by the work', async () => {
    const [free, taken, blocked] = [freeAddress(), (await shop.customer()).email, (await blockedCustomer()).email]
    const answer = async (email: string) => {
      const response = await shop.visitor().fetch('/api/account/register', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }),
      })
      return { status: response.status, body: await response.text(), headers: [...response.headers].filter(([name]) => name !== 'date') }
    }
    const answers: object[] = []
    const work: string[][] = []
    for (const email of [free, taken, blocked]) work.push(await watchDatabase(async () => answers.push(await answer(email))))
    expect(answers[0]).toMatchObject({ status: 204, body: '' })
    expect([answers[1], answers[2]]).toEqual([answers[0], answers[0]])
    expect(work[0]).toContain('insert emailLinks')
    expect(work[1]).toEqual(work[0])
    // The one difference: a blocked account gets no email.
    expect(work[2]).toEqual(work[0]?.filter((step) => step !== 'insert mails'))

    expect(await shop.mailsTo(free)).toEqual(['Confirm your email address – Webshop'])
    expect(await shop.mailsTo(taken)).toEqual(['You already have an account – Webshop'])
    expect(await shop.mailsTo(blocked)).toEqual([])
  })

  it('who has an account is told so by email, with the ways to sign in and to set a new password', async () => {
    const { email } = await shop.customer()
    await ask(email)
    const text = (await shop.database.mails.findOne({ to: email }))?.text ?? ''
    for (const path of ['login', 'forgot-password']) expect(text).toContain(`${shop.config.publicUrl.href}${path}\n`)
    expect(text).not.toContain('#')
  })

  it('gets one account when a link is used twice, also at the same moment', async () => {
    const email = freeAddress()
    const token = await linkTo(email)
    const codes = (await Promise.all([register(token), register(token)])).map(({ status, error }) => error?.code ?? status)
    expect(codes.sort()).toEqual([200, 'account.email_link_invalid'])
    expect((await register(token)).error?.code).toBe('account.email_link_invalid')
    expect((await read(token)).error?.code).toBe('account.email_link_invalid')
    expect(await accountsWith(email)).toBe(1)
  })

  it('gets one account when two links are used at the same moment', async () => {
    for (let i = 0; i < 3; i++) {
      await shop.database.limits.deleteMany({})
      const email = freeAddress()
      const tokens = [await linkTo(email), await linkTo(email)]
      const codes = (await Promise.all(tokens.map((token) => register(token)))).map(({ status, error }) => error?.code ?? status)
      expect(codes.sort()).toEqual([200, 'account.email_link_invalid'])
      expect([await accountsWith(email), await shop.database.emailLinks.countDocuments({ email })]).toEqual([1, 0])
    }
  })

  it('can use any of the links, because a stranger may have asked for the newest', async () => {
    const email = freeAddress()
    const [own, ofStranger] = [await linkTo(email), await linkTo(email)]
    expect((await read(ofStranger)).status).toBe(200)
    expect((await register(own)).status).toBe(200)
    expect((await register(ofStranger)).error?.code).toBe('account.email_link_invalid')
  })

  it('cannot use a link that is too old, even if MongoDB has not deleted it yet', async () => {
    const email = freeAddress()
    const token = await linkTo(email)
    const link = await shop.database.emailLinks.findOne({ email })
    if (!link) throw new Error('There is no link')
    await shop.database.emailLinks.updateOne({ email }, { $set: { expiresAt: new Date(Date.now() - 1) } })
    // The time can also be over between the first look and the use.
    const work = vi.fn()
    await expect(shop.services.emailLinks.use(link, work)).rejects.toMatchObject({ code: 'account.email_link_invalid' })
    expect(work).not.toHaveBeenCalled()
    for (const answer of [await read(token), await register(token)]) expect([answer.status, answer.error?.code]).toEqual([400, 'account.email_link_invalid'])
    expect(await accountsWith(email)).toBe(0)
  })

  it('cannot use a link when the address got an account meanwhile', async () => {
    const email = freeAddress()
    const token = await linkTo(email)
    const { _id } = await insertAccount(email)
    for (const answer of [await read(token), await register(token)]) expect(answer.error?.code).toBe('account.email_link_invalid')
    expect(await shop.database.users.find({ email }).toArray()).toMatchObject([{ _id, name: 'Old' }])
  })

  it('cannot use a link when the address gets an account at the last moment', async () => {
    const email = freeAddress()
    const token = await linkTo(email)
    beforeUse(() => insertAccount(email))
    expect((await register(token)).error?.code).toBe('account.email_link_invalid')
    expect(await shop.database.users.find({ email }).toArray()).toMatchObject([{ name: 'Old' }])
  })

  it('keeps the link when the server has too much to do', async () => {
    const token = await linkTo(freeAddress())
    // As in the test for a forgotten password: all places are taken until the answer is here.
    let isOver = false
    const stayInLine = async () => {
      while (!isOver) await hashPassword('takes a place')
    }
    const others = Promise.all(Array.from({ length: 22 }, stayInLine))
    const { error } = await register(token)
    isOver = true
    await others
    expect(error?.code).toBe('generic.too_many_requests')
    expect((await register(token)).status).toBe(200)
  })

  it('replaces the session of somebody else on this device', async () => {
    const client = await shop.customer()
    const before = client.cookie
    const email = freeAddress()
    await register(await linkTo(email), client)
    expect((await client.call(api.account.session, {})).data.user).toMatchObject({ email })
    expect((await Object.assign(shop.visitor(), { cookie: before }).call(api.account.session, {})).data.user).toBeNull()
  })

  it('can become the first admin, as docs/deployment.md says', { timeout: 60_000 }, async () => {
    const email = freeAddress()
    const makeAdmin = async () => {
      const cli = spawn(process.execPath, [join(import.meta.dirname, '../../src/cli.ts'), 'admin', email], {
        env: {
          PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, MONGODB_URI: shop.config.mongoUri, SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', STORAGE_FOLDER: shop.folder,
          STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_PUBLISHABLE_KEY: 'pk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec_1',
        },
      })
      let output = ''
      for (const stream of [cli.stdout, cli.stderr]) stream.on('data', (data) => { output += String(data) })
      const code = await new Promise((resolve) => cli.once('close', resolve))
      return [code, output.trim()]
    }
    const token = await linkTo(email)
    expect(await makeAdmin()).toEqual([1, 'There is no account with this address. Register in the shop first, and open the link in the email.'])
    const client = shop.visitor()
    await register(token, client)
    expect(await makeAdmin()).toEqual([0, 'Done. The account is an admin now.'])
    expect((await client.call(api.account.session, {})).data.user).toMatchObject({ email, role: 'admin' })
  })
})

describe('an account that changes its address', () => {
  it('keeps the old one until the link is opened, and saves the name at once', async () => {
    const client = await shop.customer()
    const email = freeAddress()
    expect((await change(client, email, 'Anna Nagy')).data).toMatchObject({ name: 'Anna Nagy', email: client.email })
    expect((await client.call(api.account.session, {})).data.user).toMatchObject({ name: 'Anna Nagy', email: client.email })
    expect([await shop.mailsTo(client.email), await shop.mailsTo(email)])
      .toEqual([['A new email address for your account – Webshop'], ['Confirm your new email address – Webshop']])
    const token = await shop.tokenTo(email)
    expect((await shop.database.mails.findOne({ to: email }))?.text).toContain(`${shop.config.publicUrl.href}confirm-email#${token}\n`)
    expect((await read(token)).data).toEqual({ email, isNew: false })

    // Without a session, as on another device.
    expect(await confirm(token)).toEqual({ status: 204, data: undefined, error: null })
    expect((await client.call(api.account.session, {})).data.user).toMatchObject({ name: 'Anna Nagy', email })
    expect((await shop.visitor().call(api.account.login, { body: { email, password: PASSWORD } })).status).toBe(200)
    expect((await shop.visitor().call(api.account.login, { body: { email: client.email, password: PASSWORD } })).error?.code).toBe('account.invalid_credentials')
    expect((await confirm(token)).error?.code).toBe('account.email_link_invalid')

    const [asked, changed] = await shop.database.mails.find({ to: client.email }).sort({ _id: 1 }).toArray()
    expect([asked?.text, changed?.text]).toEqual([expect.stringContaining(email), expect.stringContaining(email)])
    // A link for a new password would go to the new address.
    expect([asked?.text.includes('/forgot-password'), changed?.text.includes('/forgot-password')]).toEqual([true, false])
  })

  it('needs its password for the link, so that a mailbox that was a typo does not get it', async () => {
    const client = await shop.customer()
    const token = await linkToChange(client, freeAddress())
    const { status, error } = await confirm(token, 'a guess')
    expect([status, error?.code]).toEqual([400, 'account.wrong_password'])
    expect(await accountsWith(client.email)).toBe(1)
    // The link still works for the right person, but nobody can go on guessing.
    for (let i = 0; i < 8; i++) await confirm(token, `guess ${i}`)
    expect((await confirm(token)).error?.code).toBe('generic.too_many_requests')
    await shop.database.limits.deleteMany({})
    expect((await confirm(token)).status).toBe(204)
  })

  it('sees no difference when the new one is taken or blocked, but its owner is told', async () => {
    const [free, taken, blocked] = [freeAddress(), (await shop.customer()).email, (await blockedCustomer()).email]
    const seen = []
    const work = []
    for (const email of [free, taken, blocked]) {
      const client = await shop.customer()
      const earlier = await linkToChange(client, freeAddress())
      await shop.database.mails.deleteMany({ to: client.email })
      let answer
      work.push(await watchDatabase(async () => { answer = await change(client, email) }))
      const mails = await shop.database.mails.find({ to: client.email }).toArray()
      seen.push(JSON.parse(JSON.stringify({
        answer, mails: mails.map(({ subject, text }) => ({ subject, text })),
        // Whoever asked could also try the link to an address of their own that they asked for before.
        earlier: (await read(earlier)).error?.code,
      }).replaceAll(client.email, 'own').replaceAll(client.id, 'id').replaceAll(email, 'new')) as object)
    }
    expect(seen[0]).toMatchObject({ answer: { status: 200, data: { email: 'own' } }, mails: [{}], earlier: 'account.email_link_invalid' })
    expect([seen[1], seen[2]]).toEqual([seen[0], seen[0]])
    expect(work[1]).toEqual(work[0])
    expect(work[2]).toHaveLength((work[0]?.length ?? 0) - 1)
    expect(await shop.mailsTo(free)).toEqual(['Confirm your new email address – Webshop'])
    expect(await shop.mailsTo(taken)).toEqual(['You already have an account – Webshop'])
    expect(await shop.mailsTo(blocked)).toEqual([])
  })

  it('needs no password and sends no email for its own address, also in capital letters', async () => {
    const client = await shop.customer()
    const waiting = await linkToChange(client, freeAddress())
    await shop.database.mails.deleteMany({ to: client.email })
    const { status, data } = await client.call(api.account.updateProfile, { body: { name: 'Anna Nagy', email: client.email.toUpperCase() } })
    expect([status, data.name, data.email]).toEqual([200, 'Anna Nagy', client.email])
    expect(await shop.mailsTo(client.email)).toEqual([])
    // Saving the name does not end what waits.
    expect((await read(waiting)).status).toBe(200)
  })

  it('sends nothing when it has the new address already, although the request did not know', async () => {
    const client = await shop.customer()
    const caller = { id: new ObjectId(client.id), name: 'Anna Kiss', email: client.email, role: 'customer' as const }
    const email = freeAddress()
    await confirm(await linkToChange(client, email))
    await shop.database.mails.deleteMany({ to: email })
    expect(await shop.services.accounts.updateProfile(caller, { name: 'Anna Kiss', email, password: PASSWORD }, '192.0.2.5')).toMatchObject({ email })
    expect(await shop.mailsTo(email)).toEqual([])
  })

  it('can only use the newest link', async () => {
    const client = await shop.customer()
    const email = freeAddress()
    const [first, second] = [await linkToChange(client, email), await linkToChange(client, email)]
    const third = await linkToChange(client, freeAddress())
    for (const token of [first, second]) expect((await confirm(token)).error?.code).toBe('account.email_link_invalid')
    expect((await confirm(third)).status).toBe(204)
  })

  it('stays as it is when the link is too old', async () => {
    const client = await shop.customer()
    const token = await linkToChange(client, freeAddress())
    await shop.database.emailLinks.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1) } })
    expect((await confirm(token)).error?.code).toBe('account.email_link_invalid')
    expect(await accountsWith(client.email)).toBe(1)
  })

  it('stays as it is when the new address gets an account meanwhile', async () => {
    const client = await shop.customer()
    const email = freeAddress()
    const token = await linkToChange(client, email)
    const ofNewCustomer = await linkTo(email)
    expect((await register(ofNewCustomer)).status).toBe(200)
    // Not even when that account is gone again.
    await shop.database.users.deleteOne({ email })
    for (const answer of [await read(token), await confirm(token)]) expect(answer.error?.code).toBe('account.email_link_invalid')
    expect(await accountsWith(client.email)).toBe(1)
  })

  it('stays as it is when the new address gets an account at the last moment', async () => {
    const client = await shop.customer()
    const email = freeAddress()
    const token = await linkToChange(client, email)
    beforeUse(() => insertAccount(email))
    expect((await confirm(token)).error?.code).toBe('account.email_link_invalid')
    expect([await accountsWith(client.email), await accountsWith(email)]).toEqual([1, 1])
  })

  it.each(['a new password', 'a reset', 'a block', 'a block as a demo account', 'a deletion'])('is stopped by %s', async (what) => {
    const client = await shop.customer()
    const { email } = client
    const newEmail = freeAddress()
    const token = await linkToChange(client, newEmail)
    let password = PASSWORD
    if (what === 'a new password') {
      password = NEW_PASSWORD
      await client.call(api.account.changePassword, { body: { currentPassword: PASSWORD, newPassword: password } })
    } else if (what === 'a reset') {
      password = NEW_PASSWORD
      await shop.visitor().call(api.account.requestPasswordReset, { body: { email } })
      await shop.visitor().call(api.account.resetPassword, { body: { token: await shop.tokenTo(email), newPassword: password } })
    } else if (what === 'a block') {
      await block(client.id)
      expect((await read(token)).error?.code).toBe('account.email_link_invalid')
      await block(client.id, false)
    } else if (what === 'a deletion') {
      expect((await client.call(api.account.delete, { body: { password } })).status).toBe(204)
      expect(await shop.database.emailLinks.countDocuments({ userId: new ObjectId(client.id) })).toBe(0)
    } else {
      password = DEMO_PASSWORD
      await shop.database.users.updateOne({ email }, { $set: { passwordHash: await hashPassword(password), role: 'admin' } })
      const { database, config, services: { sessions } } = shop
      await blockDemoAccounts({ database, isOnline: true, sessions, log: createLog(config) })
      await shop.database.users.updateOne({ email }, { $set: { isBlocked: false, role: 'customer' } })
    }
    for (const answer of [await read(token), await confirm(token, password)]) expect(answer.error?.code).toBe('account.email_link_invalid')
    expect(await accountsWith(newEmail)).toBe(0)
  })

  it('cannot start when a new password or a block comes in between', async () => {
    for (const changes of [{ passwordHash: await hashPassword(NEW_PASSWORD) }, { isBlocked: true }]) {
      const client = await shop.customer()
      const email = freeAddress()
      // After the password was checked, and before the link is written.
      vi.spyOn(shop.services.emailLinks, 'maySend').mockImplementationOnce(async () => {
        await shop.database.users.updateOne({ email: client.email }, { $set: changes })
        return true
      })
      expect((await change(client, email, 'Too late')).error?.code).toBe('account.not_signed_in')
      expect([await shop.mailsTo(email), await shop.database.emailLinks.countDocuments({ email })]).toEqual([[], 0])
      expect(await shop.database.users.findOne({ email: client.email })).toMatchObject({ name: 'Anna Kiss' })
    }
  })

  it('leaves no link behind when a new password is set at the same moment', async () => {
    const client = await shop.customer()
    const caller = { id: new ObjectId(client.id), name: 'Anna Kiss', email: client.email, role: 'customer' as const }
    const { accounts, emailLinks } = shop.services
    const send = emailLinks.send.bind(emailLinks)
    let newPassword: Promise<unknown> | undefined
    vi.spyOn(emailLinks, 'send').mockImplementationOnce(async (...args) => {
      await send(...args)
      // It has to wait for this transaction. If it did not, it would be done now and would have missed the link.
      newPassword = (await shop.startMeanwhile(() =>
        accounts.changePassword(caller, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, '192.0.2.6'))).done
    })
    // The same name, so that only the count of the account changes.
    await change(client, freeAddress())
    expect(newPassword).toBeDefined()
    await newPassword
    expect(await shop.database.emailLinks.countDocuments({ userId: caller.id })).toBe(0)
  })

  it('cannot finish when a new password or a block comes in between', async () => {
    for (const changes of [{ passwordHash: await hashPassword(NEW_PASSWORD) }, { isBlocked: true }]) {
      const client = await shop.customer()
      const token = await linkToChange(client, freeAddress())
      beforeUse(() => shop.database.users.updateOne({ email: client.email }, { $set: changes }))
      expect((await confirm(token)).error?.code).toBe('account.email_link_invalid')
      expect(await accountsWith(client.email)).toBe(1)
    }
  })

  it('ends the links for a new password that went to the old address', async () => {
    const client = await shop.customer()
    await shop.visitor().call(api.account.requestPasswordReset, { body: { email: client.email } })
    const resetToken = await shop.tokenTo(client.email)
    await confirm(await linkToChange(client, freeAddress()))
    const { error } = await shop.visitor().call(api.account.resetPassword, { body: { token: resetToken, newPassword: NEW_PASSWORD } })
    expect(error?.code).toBe('account.reset_link_invalid')
  })
})

describe('a link for a new password', () => {
  const askForReset = (email: string) => shop.visitor().call(api.account.requestPasswordReset, { body: { email } })
  const resetsOf = async ({ id, email }: { id: string; email: string }) => ({
    links: await shop.database.passwordResets.countDocuments({ userId: new ObjectId(id) }),
    mails: (await shop.mailsTo(email)).filter((subject) => subject.startsWith('Set a new password')).length,
  })
  /** What can happen to an account while somebody asks for a link. */
  const prepare = async (what: string) => {
    const client = await shop.customer()
    if (what === 'a new address') {
      const token = await linkToChange(client, freeAddress())
      return { client, work: () => confirm(token) }
    }
    if (what === 'a deletion') return { client, work: () => client.call(api.account.delete, { body: { password: PASSWORD } }) }
    const admin = await shop.admin()
    return { client, work: () => admin.call(api.admin.updateUser, { params: { id: client.id }, body: { isBlocked: true } }) }
  }

  it.each(['a new address', 'a block', 'a deletion'])('is not sent when %s comes first at the last moment', async (what) => {
    const { client, work } = await prepare(what)
    shop.beforeTransaction(async () => expect((await work()).error).toBeNull())
    // The answer for an address without an account.
    expect(await askForReset(client.email)).toEqual({ status: 204, data: undefined, error: null })
    expect(await shop.database.users.countDocuments({ email: client.email, isBlocked: false })).toBe(0)
    expect(await resetsOf(client)).toEqual({ links: 0, mails: 0 })
  })

  it.each(['a new address', 'a deletion'])('is ended by %s at the same moment', async (what) => {
    const { client, work } = await prepare(what)
    const { mails } = shop.services
    const queue = mails.queue.bind(mails)
    let change: ReturnType<typeof work> | undefined
    // The last step of the transaction: the link is written, but nobody else can see it yet.
    vi.spyOn(mails, 'queue').mockImplementationOnce(async (...args) => {
      await queue(...args)
      await shop.startMeanwhile(() => (change = work()))
    })
    expect(await askForReset(client.email)).toMatchObject({ status: 204, error: null })
    expect(await change).toMatchObject({ status: 204, error: null })
    expect((await resetsOf(client)).links).toBe(0)
  })
})

describe('the links', () => {
  it('are of two kinds, and one does not work for the other', async () => {
    const client = await shop.customer()
    const [toChange, toRegister] = [await linkToChange(client, freeAddress()), await linkTo(freeAddress())]
    const users = await shop.database.users.countDocuments()
    expect([(await register(toChange)).error?.code, (await confirm(toRegister)).error?.code]).toEqual(Array(2).fill('account.email_link_invalid'))
    expect(await shop.database.users.countDocuments()).toBe(users)
    expect([(await read(toChange)).status, (await read(toRegister)).status]).toEqual([200, 200])
  })

  it('leave with a deleted account, also those that nobody got', async () => {
    const client = await shop.customer()
    await ask(client.email)
    expect(await shop.database.emailLinks.countDocuments({ email: client.email })).toBe(1)
    await client.call(api.account.delete, { body: { password: PASSWORD } })
    expect(await shop.database.emailLinks.countDocuments({ email: client.email })).toBe(0)
  })

  it('go to one mailbox at most three times an hour, for registrations and changes together, and nobody sees it', async () => {
    const client = await shop.customer()
    for (const email of [freeAddress(), (await shop.customer()).email]) {
      await shop.database.limits.deleteMany({})
      expect((await change(client, email)).status).toBe(200)
      for (let network = 1; network <= 4; network++) expect(await ask(email, { 'x-forwarded-for': `192.0.2.${network}` })).toMatchObject({ status: 204, error: null })
      expect((await change(client, email)).data).toMatchObject({ email: client.email })
      expect(await shop.mailsTo(email)).toHaveLength(3)
    }
  })

  it('stay valid when the mailbox gets no more emails', async () => {
    const client = await shop.customer()
    const email = freeAddress()
    let token = ''
    for (let i = 0; i < 3; i++) token = await linkToChange(client, email)
    await change(client, email)
    expect(await shop.tokenTo(email)).toBe(token)
    expect((await confirm(token)).status).toBe(204)
  })

  it('go to at most twenty mailboxes an hour for one network, for registrations and changes together', async () => {
    const client = await shop.customer()
    await shop.database.limits.deleteMany({})
    const answers = await Promise.all(Array.from({ length: 19 }, () => ask(freeAddress())))
    expect(answers.map(({ status }) => status)).toEqual(Array(19).fill(204))
    expect((await change(client, freeAddress())).status).toBe(200)
    // Whether the address has an account or not.
    for (const email of [freeAddress(), client.email]) expect((await ask(email)).error?.code).toBe('generic.too_many_requests')
    expect((await change(client, freeAddress(), 'Not saved')).error?.code).toBe('generic.too_many_requests')
    expect((await ask(freeAddress(), { 'x-forwarded-for': '192.0.2.9' })).status).toBe(204)
  })

  it('cannot be found by trying', async () => {
    const tries = [read, register, confirm]
    for (let i = 0; i < 20; i++) expect((await tries[i % 3]?.(`guess ${i}`))?.error?.code).toBe('account.email_link_invalid')
    for (const attempt of tries) expect((await attempt('guess')).error?.code).toBe('generic.too_many_requests')
  })

  it('never get into the log', async () => {
    const lines: string[] = []
    const log = createLog({ logLevel: 'debug', isProduction: true }, { write: (line) => void lines.push(line) })
    const server = createServer(createApp({ ...shop, log }))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const post = async (path: string, body: object) => (await fetch(url + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })).status
    try {
      const [email, newEmail] = [freeAddress(), freeAddress()]
      expect(await post('/api/account/register', { email })).toBe(204)
      const token = await shop.tokenTo(email)
      const newToken = await linkToChange(await shop.customer(), newEmail)
      expect(await post('/api/account/email-link', { token })).toBe(200)
      expect(await post('/api/account/register/confirm', { token, name: 'Eve', password: PASSWORD })).toBe(200)
      expect(await post('/api/account/register/confirm', { token, name: 'Eve', password: PASSWORD })).toBe(400)
      expect(await post('/api/account/email/confirm', { token: newToken, password: PASSWORD })).toBe(204)
      expect(lines.length).toBeGreaterThanOrEqual(5)
      for (const secret of [token, newToken, hashToken(token), email, newEmail, PASSWORD]) expect(lines.join('')).not.toContain(secret)
    } finally {
      server.closeAllConnections()
      server.close()
    }
  })
})

it('lets accounts from before go on without confirming anything', async () => {
  const { email } = await insertAccount(freeAddress())
  const client = shop.visitor()
  expect((await client.call(api.account.login, { body: { email, password: PASSWORD } })).data).toMatchObject({ email })
  expect((await client.call(api.account.updateProfile, { body: { name: 'Anna Kiss', email } })).data).toMatchObject({ name: 'Anna Kiss', email })
  await confirm(await linkToChange(client, `new-${email}`))
  expect((await client.call(api.account.session, {})).data.user).toMatchObject({ email: `new-${email}` })
})
