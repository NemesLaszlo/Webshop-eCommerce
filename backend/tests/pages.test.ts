import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import { api, MAX_POLICY_LENGTH, POLICY_SLUGS, type PolicySlug } from '@webshop/shared'
import { MongoClient } from 'mongodb'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DEMO_PAGES } from '../seed/pages.ts'
import { Database } from '../src/database/database.ts'
import { createLog } from '../src/log.ts'
import { policyParagraphs } from '../src/mail/policyTexts.ts'
import { seed } from '../src/seed.ts'
import { createServices } from '../src/services.ts'
import { PolicyService } from '../src/shop/policy.service.ts'
import { TestShop, type TestClient } from './support/shop.ts'

let shop: TestShop
let admin: TestClient
let otherAdmin: TestClient
let visitor: TestClient
beforeAll(async () => {
  shop = await TestShop.open()
  admin = await shop.admin('Admin')
  otherAdmin = await shop.admin('Other Admin')
  visitor = shop.visitor()
})
afterAll(() => shop[Symbol.asyncDispose]())
afterEach(async () => {
  vi.restoreAllMocks()
  await shop.database.policyVersions.deleteMany({})
})

const publish = (slug: PolicySlug, text: string, baseVersion: number, client = admin) =>
  client.call(api.admin.publishPage, { params: { slug }, body: { text, baseVersion } })
const read = (slug: PolicySlug, version?: number) => visitor.call(api.pages.get, { params: { slug }, query: version === undefined ? {} : { version } })
const listed = async () => (await visitor.call(api.pages.list, {})).data.map(({ slug, version }) => ({ slug, version }))
const storedVersions = async (slug: PolicySlug) => (await shop.database.policyVersions.find({ slug }).sort({ version: 1 }).toArray()).map(({ version }) => version)
/** The same database after a start with an address on the internet. */
const servicesOnline = () => createServices({ ...shop, config: { ...shop.config, isOnline: true }, log: createLog(shop.config) })
/** Lets others publish at the last moment before the next version is stored. */
const beforeInsert = (work: () => Promise<unknown>) => {
  const { policyVersions } = shop.database
  const insertOne = policyVersions.insertOne.bind(policyVersions)
  vi.spyOn(policyVersions, 'insertOne').mockImplementationOnce(async (page) => {
    await work()
    return insertOne(page)
  })
}

describe('a page', () => {
  it('has a link and an address as soon as an admin has published a text', async () => {
    expect(await listed()).toEqual([])
    expect(await read('terms')).toMatchObject({ status: 404, error: { code: 'page.not_found' } })
    expect((await admin.call(api.admin.page, { params: { slug: 'terms' } })).data)
      .toEqual({ slug: 'terms', version: 0, text: '', isDemo: false, publishedAt: null, publishedBy: null })

    const { data } = await publish('terms', '# Our terms', 0)
    expect(data).toEqual({ slug: 'terms', version: 1, text: '# Our terms', isDemo: false, publishedAt: expect.any(String) as string, publishedBy: 'Admin' })
    expect((await admin.call(api.admin.page, { params: { slug: 'terms' } })).data).toEqual(data)
    expect(await listed()).toEqual([{ slug: 'terms', version: 1 }])
    expect((await read('terms')).data).toMatchObject({ text: '# Our terms', isCurrent: true })
  })

  it('says nothing about admins or the demo to customers', async () => {
    await publish('terms', 'Terms', 0)
    const page = await (await visitor.fetch('/api/pages/terms')).json() as object
    const list = await (await visitor.fetch('/api/pages')).json() as object[]
    expect(Object.keys(page).sort()).toEqual(['isCurrent', 'publishedAt', 'slug', 'text', 'version'])
    expect(list.map((entry) => Object.keys(entry).sort())).toEqual([['publishedAt', 'slug', 'version']])
  })

  it('takes the longest text, also with accents', async () => {
    const text = 'ő'.repeat(MAX_POLICY_LENGTH)
    expect((await publish('privacy', text, 0)).status).toBe(200)
    expect((await read('privacy')).data.text).toBe(text)
    expect((await publish('privacy', `${text}ő`, 1)).error).toMatchObject({ code: 'generic.invalid_input', fields: { text: [expect.any(String)] } })
  })

  it('keeps HTML as the characters that were typed', async () => {
    const text = '<script>alert(1)</script> <img src=x onerror=alert(1)>'
    await publish('contact', text, 0)
    expect((await read('contact')).data.text).toBe(text)
  })

  it('disappears with an empty text, and can come back', async () => {
    await publish('terms', 'First', 0)
    expect((await publish('terms', '  \n', 1)).data).toMatchObject({ version: 2, text: '' })
    expect(await listed()).toEqual([])
    expect((await read('terms')).status).toBe(404)
    // An order can name the first version.
    expect((await read('terms', 1)).data).toMatchObject({ text: 'First', isCurrent: false })
    expect((await read('terms', 2)).status).toBe(404)
    expect((await publish('terms', 'Third', 2)).data.version).toBe(3)
    expect(await listed()).toEqual([{ slug: 'terms', version: 3 }])
  })

  it('that never had a text stays as it is when an empty one is published', async () => {
    expect((await publish('terms', '', 0)).data).toMatchObject({ version: 0, publishedAt: null })
    expect(await storedVersions('terms')).toEqual([])
  })

  it('is one of four', async () => {
    expect((await admin.call(api.admin.pages, {})).data.map(({ slug, version, hasText }) => ({ slug, version, hasText })))
      .toEqual(POLICY_SLUGS.map((slug) => ({ slug, version: 0, hasText: false })))
    expect((await visitor.fetch('/api/pages/imprint')).status).toBe(400)
    await publish('returns', 'Returns', 0)
    expect((await admin.call(api.admin.pages, {})).data.find(({ slug }) => slug === 'returns')).toMatchObject({ version: 1, hasText: true, publishedBy: 'Admin' })
    expect(await shop.services.policies.listEmpty()).toEqual(['contact', 'terms', 'privacy'])
  })

  it('is not read as a whole where only its version matters', async () => {
    await publish('terms', 'x'.repeat(MAX_POLICY_LENGTH), 0)
    await publish('returns', 'Returns', 0)
    await publish('returns', '', 1)
    const client = new MongoClient(shop.config.mongoUri, { monitorCommands: true })
    const answers: string[] = []
    client.on('commandSucceeded', ({ commandName, reply }) => {
      if (commandName === 'find') answers.push(JSON.stringify(reply))
    })
    const policies = new PolicyService(Object.create(shop.database, { policyVersions: { value: client.db().collection('policyVersions') } }) as Database, false)
    expect(await policies.list()).toMatchObject([{ slug: 'terms', version: 1 }])
    expect((await policies.listForAdmin()).map(({ hasText }) => hasText)).toEqual([false, true, false, false])
    expect(await policies.listEmpty()).toEqual(['contact', 'returns', 'privacy'])
    expect(await policies.currentForOrder()).toEqual({ terms: 1, returns: null })
    await client.close()
    expect(answers).toHaveLength(14)
    expect(Math.max(...answers.map(({ length }) => length))).toBeLessThan(2_000)
  })

  it('is written by admins only', async () => {
    const customer = await shop.customer()
    const calls = (client: TestClient) => Promise.all([
      client.call(api.admin.pages, {}), client.call(api.admin.page, { params: { slug: 'terms' } }), publish('terms', 'Mine', 0, client),
    ])
    expect((await calls(customer)).map(({ status }) => status)).toEqual([403, 403, 403])
    expect((await calls(visitor)).map(({ status }) => status)).toEqual([401, 401, 401])
    expect(await storedVersions('terms')).toEqual([])
  })
})

describe('older versions', () => {
  it.each(['terms', 'returns'] as const)('of %s stay readable, because orders name them', async (slug) => {
    for (const [index, text] of ['One', 'Two', 'Three'].entries()) await publish(slug, text, index)
    expect((await read(slug)).data).toMatchObject({ version: 3, text: 'Three', isCurrent: true })
    expect((await read(slug, 2)).data).toMatchObject({ version: 2, text: 'Two', isCurrent: false })
    expect((await read(slug, 3)).data.isCurrent).toBe(true)
    expect((await read(slug, 99)).error?.code).toBe('page.not_found')
  })

  it.each(['contact', 'privacy'] as const)('of %s are removed', async (slug) => {
    await publish(slug, 'Old number', 0)
    await publish(slug, 'New number', 1)
    expect((await read(slug, 1)).error?.code).toBe('page.not_found')
    expect((await read(slug, 2)).data.text).toBe('New number')
    expect(await storedVersions(slug)).toEqual([2])
  })

  it('of Contact stay hidden when the server stopped before it removed them, and the next try does it', async () => {
    await publish('contact', 'Old number', 0)
    vi.spyOn(shop.database.policyVersions, 'deleteMany').mockRejectedValueOnce(new Error('The server stopped'))
    expect((await publish('contact', 'New number', 1)).status).toBe(500)
    expect(await storedVersions('contact')).toEqual([1, 2])
    expect((await read('contact', 1)).error?.code).toBe('page.not_found')
    expect((await publish('contact', 'New number', 1)).data.version).toBe(2)
    expect(await storedVersions('contact')).toEqual([2])
  })
})

describe('two admins', () => {
  it('who publish different texts at the same moment make one version', async () => {
    const answers = await Promise.all([publish('terms', 'Mine', 0), publish('terms', 'Theirs', 0, otherAdmin)])
    expect(answers.map(({ status, error }) => error?.code ?? status).sort()).toEqual([200, 'page.changed_meanwhile'])
    expect(await storedVersions('terms')).toEqual([1])
    expect((await read('terms')).data.text).toBe(answers.find(({ error }) => !error)?.data.text)
  })

  it.each([['Theirs', 'page.changed_meanwhile'], ['Mine', 200]])('who meet at the same number: with "%s" the slower one gets %s', async (text, expected) => {
    beforeInsert(() => publish('terms', text, 0, otherAdmin))
    const { status, error, data } = await publish('terms', 'Mine', 0)
    expect(error?.code ?? status).toBe(expected)
    if (!error) expect(data).toMatchObject({ version: 1, publishedBy: 'Other Admin' })
    expect(await storedVersions('terms')).toEqual([1])
    expect((await read('terms')).data.text).toBe(text)
  })

  it('cannot lose a text without a word, also when its number became free again', async () => {
    await publish('contact', 'One', 0)
    beforeInsert(async () => {
      await publish('contact', 'Two', 1, otherAdmin)
      await publish('contact', 'Three', 2, otherAdmin)
    })
    expect((await publish('contact', 'Mine', 1)).error?.code).toBe('page.changed_meanwhile')
    expect((await read('contact')).data).toMatchObject({ version: 3, text: 'Three' })
    expect(await storedVersions('contact')).toEqual([3])
  })

  it('see that somebody else has published since the page was loaded', async () => {
    await publish('returns', 'One', 0, otherAdmin)
    expect((await publish('returns', 'Mine', 0)).error?.code).toBe('page.changed_meanwhile')
    // A version that does not exist yet, too.
    expect((await publish('returns', 'Mine', 2)).error?.code).toBe('page.changed_meanwhile')
    expect((await read('returns')).data.text).toBe('One')
  })

  it('get the current version for the same text, also with an old number', async () => {
    const { data: first } = await publish('terms', 'One', 0)
    const again = await publish('terms', 'One\n', 0, otherAdmin)
    expect(again).toMatchObject({ status: 200, data: first })
    expect(await storedVersions('terms')).toEqual([1])
  })
})

describe('the text of the demo', () => {
  it('shows in a shop that is only for trying, and never in one that is online', async () => {
    await using demo = await TestShop.open()
    await seed(demo.database, demo.services, demo.config.shop)
    expect((await demo.visitor().call(api.pages.list, {})).data.map(({ slug, version }) => ({ slug, version }))).toEqual(POLICY_SLUGS.map((slug) => ({ slug, version: 1 })))
    for (const slug of POLICY_SLUGS) {
      const { data } = await demo.visitor().call(api.pages.get, { params: { slug } })
      expect(data).toMatchObject({ text: DEMO_PAGES[slug], isCurrent: true })
      expect(data.text).toContain('This shop is a demo')
    }
    expect(await demo.services.policies.listEmpty()).toEqual([])

    const { policies } = createServices({ ...demo, config: { ...demo.config, isOnline: true }, log: createLog(demo.config) })
    expect(await policies.list()).toEqual([])
    for (const version of [undefined, 1]) await expect(policies.get('terms', version)).rejects.toMatchObject({ code: 'page.not_found' })
    expect(await policies.listEmpty()).toEqual([...POLICY_SLUGS])
    expect(await policies.listForAdmin()).toMatchObject(POLICY_SLUGS.map((slug) => ({ slug, version: 1, hasText: true, isDemo: true, publishedBy: 'Demo data' })))
  })

  it('passes the check that a text of an admin has to pass', () => {
    for (const text of Object.values(DEMO_PAGES)) expect(api.admin.publishPage.body?.safeParse({ text, baseVersion: 1 }).data?.text).toBe(text)
  })

  it('makes room for the one of an admin, which is also public online', async () => {
    await shop.services.policies.addDemo(DEMO_PAGES)
    expect((await publish('terms', 'Real terms', 1)).data).toMatchObject({ version: 2, isDemo: false })
    const { policies } = servicesOnline()
    expect(await policies.list()).toMatchObject([{ slug: 'terms', version: 2 }])
    expect(await policies.listEmpty()).toEqual(['contact', 'returns', 'privacy'])
    // The version of the demo does not come back as an old one.
    await expect(policies.get('terms', 1)).rejects.toMatchObject({ code: 'page.not_found' })
  })
})

describe('an order', () => {
  const current = (services = shop.services) => shop.database.transaction((session) => services.policies.currentForOrder(session))

  it('has to name the current versions of the pages that customers can read', async () => {
    expect(await current()).toEqual({ terms: null, returns: null })
    await publish('terms', 'One', 0)
    await publish('terms', 'Two', 1)
    await publish('returns', 'One', 0)
    expect(await current()).toEqual({ terms: 2, returns: 1 })
    await publish('returns', '', 1)
    expect(await current()).toEqual({ terms: 2, returns: null })
  })

  it('names no text of the demo while the shop is online', async () => {
    await shop.services.policies.addDemo(DEMO_PAGES)
    expect(await current()).toEqual({ terms: 1, returns: 1 })
    expect(await current(servicesOnline())).toEqual({ terms: null, returns: null })
    expect(await servicesOnline().policies.findForOrder({ terms: 1, returns: 1 })).toEqual([])
  })

  it('does not wait for a database that has gone silent', async () => {
    await publish('terms', 'Terms', 0)
    // Between the shop and the database, so that the connection stays open while nothing comes back.
    const uri = new URL(shop.config.mongoUri)
    const { hostname, port } = uri
    const sockets: Socket[] = []
    let isSilent = false
    const proxy = createServer((socket) => {
      const upstream = connect(Number(port), hostname)
      sockets.push(socket, upstream)
      for (const [from, to] of [[socket, upstream], [upstream, socket]] as const) {
        from.on('data', (data) => void (isSilent || to.write(data)))
        from.on('error', () => {})
      }
    })
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
    uri.host = `127.0.0.1:${(proxy.address() as AddressInfo).port}`
    const database = await Database.connect(uri.href)
    const policies = new PolicyService(database, false)
    expect(await policies.findForOrder({ terms: 1, returns: null })).toHaveLength(1)

    isSilent = true
    const start = Date.now()
    await expect(policies.findForOrder({ terms: 1, returns: null })).rejects.toThrow()
    expect(Date.now() - start).toBeLessThan(6_000)
    for (const socket of sockets) socket.destroy()
    proxy.close()
    await database.close()
  })

  it('gets the texts of its versions for the email, and not the newest ones', async () => {
    await publish('terms', '# Our terms\n\n- one\n- **two**', 0)
    await publish('terms', 'Newer terms', 1)
    await publish('returns', 'Send it back', 0)
    await shop.database.policyVersions.updateMany({}, { $set: { publishedAt: new Date('2027-01-12T23:30:00Z') } })
    const paragraphs = async (order: Parameters<typeof shop.services.policies.findForOrder>[0]) =>
      policyParagraphs(await shop.services.policies.findForOrder(order), new URL('https://shop.example'))
    expect(await paragraphs({ terms: 1, returns: 1 })).toEqual([
      'Terms, version of January 12, 2027:', '# Our terms\n\n- one\n- **two**', 'This version in the shop: https://shop.example/terms?version=1',
      'Returns, version of January 12, 2027:', 'Send it back', 'This version in the shop: https://shop.example/returns?version=1',
    ])
    expect(await paragraphs({ terms: null, returns: 1 })).toHaveLength(3)
    // Null: not recorded. Missing: made by the version before.
    expect([await paragraphs(null), await paragraphs(undefined), await paragraphs({ terms: null, returns: null })]).toEqual([[], [], []])
  })
})
