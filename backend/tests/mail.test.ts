import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readConfig } from '../src/config.ts'
import { createLog } from '../src/log.ts'
import { sendTestEmail } from '../src/mail/testEmail.ts'
import { warnAboutTestMailbox } from '../src/mail/testMailbox.ts'
import { openMailServer } from '../src/mail/transport.ts'
import type { MailSettings } from '../src/settings/mail.ts'

const SETTINGS: MailSettings = { host: '127.0.0.1', port: 1, security: 'none', auth: null, timeout: 5_000, from: 'Webshop <shop@example.com>' }
const TO = 'anna@example.com'

/** A mail server that answers "250 ok" to everything but what `answers` holds, by the start of the command. It remembers the commands. */
async function openFakeServer(answers: Record<string, string> = {}, greeting = '220 ready\r\n') {
  const commands: string[] = []
  const server = createServer((socket) => {
    let isBody = false
    socket.write(greeting)
    socket.on('data', (data) => {
      for (const command of String(data).split('\r\n').filter(Boolean)) {
        if (isBody && command !== '.') continue
        isBody = command === 'DATA'
        commands.push(command)
        const [, answer = '250 ok'] = Object.entries({ DATA: '354 go on', ...answers }).find(([start]) => command.startsWith(start)) ?? []
        socket.write(`${answer}\r\n`)
      }
    })
    socket.on('error', () => {})
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { port: (server.address() as AddressInfo).port, commands, [Symbol.dispose]: () => void server.close() }
}
const WITH_SIGN_IN = { EHLO: '250-hello\r\n250 AUTH PLAIN' }

describe('the connection to the mail server', () => {
  it('sends nothing at all when the server does not switch on encryption that is required', async () => {
    using server = await openFakeServer({ STARTTLS: '502 not here' })
    const auth = { user: 'shop', password: 'my-secret' }
    expect(await sendTestEmail({ ...SETTINGS, port: server.port, security: 'starttls', auth }, 'Webshop', TO)).toMatch(/did not switch on TLS. It answered 502/)
    expect(server.commands.map((command) => command.split(' ')[0])).toEqual(['EHLO', 'STARTTLS'])
  })

  it('stays without encryption with none, also when the server offers it', async () => {
    using server = await openFakeServer({ EHLO: '250-hello\r\n250 STARTTLS' })
    expect(await sendTestEmail({ ...SETTINGS, port: server.port }, 'Webshop', TO)).toBeNull()
    expect(server.commands).toContain('MAIL FROM:<shop@example.com>')
    expect(server.commands).not.toContain('STARTTLS')
  })

  it('gives a slow server a minute to take an email, however short the time to connect is', () => {
    const optionsOf = (timeout: number) => openMailServer({ ...SETTINGS, timeout }).options
    expect(optionsOf(5_000)).toMatchObject({ connectionTimeout: 5_000, greetingTimeout: 5_000, dnsTimeout: 5_000, socketTimeout: 60_000 })
    expect(optionsOf(300_000)).toMatchObject({ connectionTimeout: 300_000, socketTimeout: 300_000 })
  })
})

describe('a test mailbox at the start of the shop', () => {
  const online = { NODE_ENV: 'production', PUBLIC_URL: 'https://shop.example' }
  const live = { STRIPE_SECRET_KEY: 'sk_live_1', STRIPE_PUBLISHABLE_KEY: 'pk_live_1', STRIPE_WEBHOOK_SECRET: `whsec_${'x'.repeat(32)}` }
  const signIn = { SMTP_USER: 'shop-user', SMTP_PASSWORD: 'my-secret' }

  it.each<[string, Record<string, string>, boolean]>([
    ['a shop that is online', online, true],
    ['live keys', live, true],
    ['a sign-in', signIn, true],
    ['the mailbox of Compose', { ...online, SMTP_HOST: 'mailbox' }, true],
    ['a shop for trying', {}, false],
    ['a real mail server', { ...online, ...live, ...signIn, SMTP_HOST: 'mail.example.com' }, false],
  ])('with %s', (_, env, isWarned) => {
    const lines: string[] = []
    const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line) => void lines.push(line) })
    warnAboutTestMailbox(readConfig({ STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_PUBLISHABLE_KEY: 'pk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec_1', ...env }), log)
    expect(lines.map((line) => JSON.parse(line) as object)).toMatchObject(isWarned ? [{ level: 40, msg: expect.stringMatching(/your mail server in SMTP_HOST/) as string }] : [])
    expect(lines.join('')).not.toMatch(/my-secret|shop-user/)
  })
})

describe('a test email that fails says', () => {
  const auth = { user: 'shop-user', password: 'my-secret' }

  it.each<[string, Record<string, string>, RegExp]>([
    // Real servers repeat addresses, and a careless one could repeat the sign-in.
    ['that the sign-in is wrong', { ...WITH_SIGN_IN, AUTH: '535 shop-user my-secret is wrong' }, /refused the sign-in. It answered 535. Check SMTP_USER and SMTP_PASSWORD/],
    ['that the sender is refused', { ...WITH_SIGN_IN, AUTH: '235 ok', MAIL: '553 <shop@example.com> my-secret' }, /refused the sender. It answered 553. MAIL_FROM has to be/],
    ['that a sign-in is missing', { MAIL: '530 shop@example.com must sign in' }, /wants a sign-in first. It answered 530/],
    ['that the recipient is refused', { RCPT: `550 <${TO}> my-secret` }, /refused the recipient. It answered 550/],
    ['that the email is refused', { '.': `554 my-secret ${TO}` }, /refused the email after reading it. It answered 554/],
    ['that the server gave up', { MAIL: '421 my-secret' }, /It answered 421/],
  ])('%s, without what the server said', async (_, answers, message) => {
    using server = await openFakeServer(answers)
    const problem = await sendTestEmail({ ...SETTINGS, port: server.port, auth }, 'Webshop', TO)
    expect(problem).toMatch(message)
    expect(problem).not.toMatch(/my-secret|shop-user|anna|shop@/)
  })

  it('that nothing answers', async () => {
    expect(await sendTestEmail(SETTINGS, 'Webshop', TO)).toBe('Nothing answers at 127.0.0.1, port 1. Check SMTP_HOST and SMTP_PORT.')
  })

  it('that the name does not exist', async () => {
    expect(await sendTestEmail({ ...SETTINGS, host: 'mail.invalid' }, 'Webshop', TO)).toBe('No address was found for mail.invalid. Check SMTP_HOST.')
  })

  it('that the server is silent, as one that waits for TLS', async () => {
    using server = await openFakeServer({}, '')
    const problem = await sendTestEmail({ ...SETTINGS, port: server.port, security: 'starttls', timeout: 300 }, 'Webshop', TO)
    expect(problem).toMatch(/did not answer within 0.3 seconds.* write SMTP_SECURITY=tls/)
  })

  it('that the port does not start with TLS', async () => {
    using server = await openFakeServer()
    expect(await sendTestEmail({ ...SETTINGS, port: server.port, security: 'tls' }, 'Webshop', TO)).toMatch(/failed. Check SMTP_PORT and SMTP_SECURITY: tls is for port 465/)
  })
})

/** Mailpit with a certificate of its own, which takes emails only encrypted and with a sign-in. */
describe('a real mail server', { timeout: 60_000 }, () => {
  const PASSWORD = 'p@ss:#1$HOME%41'
  let folder: string
  let certificate: string
  const servers: Partial<Record<'starttls' | 'tls', StartedTestContainer>> = {}

  beforeAll(async () => {
    // Made in a container, because this image has openssl and the tests start it anyway.
    const maker = await new GenericContainer('mongo:8').withEntrypoint(['sleep']).withCommand(['60']).start()
    const { exitCode, output } = await maker.exec(['bash', '-c',
      'cd /tmp && openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost -addext subjectAltName=DNS:localhost -keyout key.pem -out cert.pem 2>/dev/null && cat cert.pem key.pem'])
    await maker.stop()
    if (exitCode !== 0) throw new Error('The certificate was not made')
    const [content = '', key = ''] = output.split(/(?=-----BEGIN PRIVATE KEY)/)
    folder = await mkdtemp(join(tmpdir(), 'webshop-mail-'))
    certificate = join(folder, 'cert.pem')
    await writeFile(certificate, content)
    const start = (security: 'starttls' | 'tls') => new GenericContainer('axllent/mailpit:v1.35.1')
      .withCopyContentToContainer([{ content, target: '/cert.pem' }, { content: key, target: '/key.pem' }])
      .withEnvironment({
        MP_SMTP_TLS_CERT: '/cert.pem', MP_SMTP_TLS_KEY: '/key.pem', MP_SMTP_AUTH: `shop:${PASSWORD}`,
        ...(security === 'tls' ? { MP_SMTP_REQUIRE_TLS: 'true' } : { MP_SMTP_REQUIRE_STARTTLS: 'true' }),
      })
      .withExposedPorts(1025, 8025).withWaitStrategy(Wait.forHttp('/readyz', 8025)).start()
    ;[servers.starttls, servers.tls] = await Promise.all([start('starttls'), start('tls')])
  }, 120_000)
  afterAll(async () => {
    await Promise.all(Object.values(servers).map((server) => server.stop()))
    await rm(folder, { recursive: true, force: true })
  })

  /** Node.js reads NODE_EXTRA_CA_CERTS only when it starts, so the command runs in a process of its own, as an operator runs it. */
  async function testEmail(security: 'starttls' | 'tls', env: Record<string, string> = {}, address = TO) {
    const cli = spawn(process.execPath, [join(import.meta.dirname, '../src/cli.ts'), 'test-email', address], {
      env: {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_PUBLISHABLE_KEY: 'pk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec_1',
        // Nothing listens there: the command needs no database.
        MONGODB_URI: 'mongodb://127.0.0.1:1', NODE_EXTRA_CA_CERTS: certificate, SMTP_HOST: 'localhost', SMTP_PORT: String(servers[security]?.getMappedPort(1025)),
        SMTP_SECURITY: security, SMTP_USER: 'shop', SMTP_PASSWORD: PASSWORD, ...env,
      },
    })
    let output = ''
    for (const stream of [cli.stdout, cli.stderr]) stream.on('data', (data) => { output += String(data) })
    const code = await new Promise((resolve) => cli.once('close', resolve))
    return [code, output.trim()]
  }
  const inMailbox = async (security: 'starttls' | 'tls') => {
    const server = servers[security]
    const { messages } = (await (await fetch(`http://${server?.getHost()}:${server?.getMappedPort(8025)}/api/v1/messages`)).json()) as
      { messages: { Subject: string; Username: string; To: { Address: string }[] }[] }
    return messages.map(({ Subject, Username, To }) => [Subject, Username, To[0]?.Address])
  }

  it.each(['starttls', 'tls'] as const)('gets the test email with %s, a sign-in and a certificate of a private authority', async (security) => {
    expect(await testEmail(security)).toEqual([0, expect.stringMatching(/^Done\. localhost took the email\. If that is the test mailbox/)])
    expect(await inMailbox(security)).toEqual([['Test email – Webshop', 'shop', TO]])
  })

  it.each(['starttls', 'tls'] as const)('is refused with %s when nobody vouches for its certificate', async (security) => {
    expect(await testEmail(security, { NODE_EXTRA_CA_CERTS: '' })).toEqual([1, expect.stringMatching(/^The certificate of localhost is not valid.*NODE_EXTRA_CA_CERTS\.$/)])
  })

  it('refuses a wrong password, and the command does not show it', async () => {
    const [code, output] = await testEmail('starttls', { SMTP_PASSWORD: 'my-secret' })
    expect([code, output]).toEqual([1, expect.stringMatching(/^localhost refused the sign-in. It answered 535. Check SMTP_USER and SMTP_PASSWORD/)])
    expect(output).not.toContain('my-secret')
  })

  it('refuses an email that is not encrypted', async () => {
    expect(await testEmail('starttls', { SMTP_SECURITY: 'none' })).toEqual([1, expect.stringMatching(/^localhost wants a sign-in first. It answered 530.*check SMTP_SECURITY\.$/)])
  })

  it('is not asked when the address is none', async () => {
    expect(await testEmail('tls', {}, 'anna')).toEqual([1, 'This is not an email address.'])
  })
})
