import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { createClient } from '@redis/client'
import { describe, expect, it } from 'vitest'
import { readConfig, type Config } from '../../src/config.ts'
import { MAIL_TABLE, PASSWORDS } from '../support/mailSettings.ts'

const stripe = { STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_PUBLISHABLE_KEY: 'pk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec_1' }
const read = (env: Record<string, string | undefined>) => readConfig({ ...stripe, ...env })

describe('settings', () => {
  it('have defaults for everything but Stripe', () => {
    expect(readConfig(stripe).shop).toMatchObject({ currency: 'eur', shippingFee: 990, freeShippingFrom: null, keepOrderDataYears: 8 })
    expect(() => readConfig({})).toThrow(/STRIPE_SECRET_KEY.*\n.*STRIPE_PUBLISHABLE_KEY.*\n.*STRIPE_WEBHOOK_SECRET/)
  })

  it.each([
    ['http in production', { NODE_ENV: 'production', PUBLIC_URL: 'http://shop.example' }, /https/],
    ['a path in the address', { PUBLIC_URL: 'https://example.com/shop' }, /domain of its own/],
    ['a password in the address', { PUBLIC_URL: 'https://admin:secret@example.com' }, /user name/],
    ['a live key next to a test key', { STRIPE_SECRET_KEY: 'sk_live_1' }, /live key/],
    ['a made-up secret of the webhook next to live keys', { STRIPE_SECRET_KEY: 'sk_live_1', STRIPE_PUBLISHABLE_KEY: 'pk_live_1', STRIPE_WEBHOOK_SECRET: 'whsec_none' }, /real one/],
    ['the same with a restricted key', { STRIPE_SECRET_KEY: 'rk_live_1', STRIPE_PUBLISHABLE_KEY: 'pk_live_1', STRIPE_WEBHOOK_SECRET: 'whsec_none' }, /real one/],
    ['the stand-in for Stripe in production', { NODE_ENV: 'production', PUBLIC_URL: 'https://shop.example', STRIPE_API_URL: 'http://x' }, /only for tests/],
    ['an amount with too many decimals', { SHOP_CURRENCY: 'jpy', SHOP_SHIPPING_FEE: '9.90' }, /decimals/],
    ['a fee that no payment can have', { SHOP_SHIPPING_FEE: '1000000.00' }, /at most 999999\.99/],
    ['a limit for free shipping that no order can reach', { SHOP_FREE_SHIPPING_FROM: '1000000' }, /at most 999999\.99/],
    ['no time at all for the data of old orders', { SHOP_KEEP_ORDER_DATA_YEARS: '0' }, /SHOP_KEEP_ORDER_DATA_YEARS/],
    ['a part of a year', { SHOP_KEEP_ORDER_DATA_YEARS: '7.5' }, /SHOP_KEEP_ORDER_DATA_YEARS/],
    ['more than a hundred years', { SHOP_KEEP_ORDER_DATA_YEARS: '101' }, /SHOP_KEEP_ORDER_DATA_YEARS/],
    ['a country that is no code', { SHOP_COUNTRIES: 'Hungary' }, /two letters/],
    ['a code that no country has', { SHOP_COUNTRIES: 'HU,AA' }, /ISO/],
    ['the wrong code of the United Kingdom', { SHOP_COUNTRIES: 'HU,UK' }, /GB/],
  ])('refuse %s', (_, env, message) => {
    expect(() => readConfig({ ...stripe, ...env })).toThrow(message)
  })

  it('keep files in a folder, or where STORAGE says', () => {
    const storageOf = (env: Record<string, string>) => readConfig({ ...stripe, ...env }).storage
    expect(storageOf({})).toEqual({ kind: 'folder', folder: 'files' })
    // Docker Compose passes what is not set as empty text.
    expect(storageOf({ STORAGE: '', STORAGE_FOLDER: '', S3_BUCKET: '' })).toEqual({ kind: 'folder', folder: 'files' })
    expect(storageOf({ STORAGE: 's3', S3_BUCKET: 'b', S3_REGION: 'eu-central-1', S3_ENDPOINT: '' }))
      .toEqual({ kind: 's3', bucket: 'b', region: 'eu-central-1', endpoint: null })
    expect(storageOf({ STORAGE: 'azure', AZURE_STORAGE_CONTAINER: 'c', AZURE_STORAGE_CONNECTION_STRING: 'text' }))
      .toEqual({ kind: 'azure', container: 'c', connectionString: 'text' })
    // A storage that is not chosen can have wrong settings.
    expect(storageOf({ STORAGE: 'folder', STORAGE_FOLDER: '/data/files', S3_ENDPOINT: 'nonsense' })).toEqual({ kind: 'folder', folder: '/data/files' })
  })

  it.each([
    [{ STORAGE: 'ftp' }, /STORAGE:/],
    [{ STORAGE: 's3', S3_BUCKET: '' }, /S3_BUCKET: It is needed.*\n.*S3_REGION: It is needed/],
    [{ STORAGE: 's3', S3_BUCKET: 'my-secret', S3_REGION: 'my-secret', S3_ENDPOINT: 'my-secret' }, /S3_ENDPOINT:/],
    [{ STORAGE: 'azure', AZURE_STORAGE_CONNECTION_STRING: 'my-secret' }, /AZURE_STORAGE_CONTAINER: It is needed/],
  ])('refuse the storage %j without repeating a value', (env, message) => {
    expect(() => readConfig({ ...stripe, ...env })).toThrow(message)
    expect(() => readConfig({ ...stripe, ...env })).toThrow(/^(?!.*my-secret)/s)
  })

  it('keep the cache in memory, in the Redis of REDIS_URL, or nowhere', () => {
    expect(read({}).cache.redis).toBeNull()
    expect(read({ CACHE: '', REDIS_URL: '', REDIS_PASSWORD: '', REDIS_PREFIX: '' }).cache.redis).toBeNull()
    // What is not used can be wrong, and Docker Compose always passes an address.
    for (const CACHE of ['memory', 'none']) {
      for (const REDIS_URL of ['redis://:x@redis:6379', 'nonsense']) expect(read({ CACHE, REDIS_URL, REDIS_PASSWORD: 'x' }).cache.redis).toBeNull()
    }
    expect(read({ CACHE: 'none', CACHE_CATALOG_LIFETIME: '1h' }).cache.catalogLifetime).toBe(0)
    expect(() => read({ CACHE: 'off' })).toThrow('CACHE: Write memory, redis or none.')
    for (const url of ['redis://localhost', 'rediss://shop:p%40ss@redis.example.com:6380/2', 'redis://[::1]:6379/']) {
      expect(read({ CACHE: 'redis', REDIS_URL: url }).cache.redis).toEqual({ url, prefix: null })
      // The package takes it too. It would throw here.
      createClient({ url })
    }
  })

  it.each([undefined, '', 'my-secret', 'http://my-secret', 'redis://', 'redis://:my-secret%@localhost', 'redis://localhost/my-secret'])(
    'refuse %j as the address of Redis', (url) => {
      expect(messageOf({ CACHE: 'redis', ...(url !== undefined && { REDIS_URL: url }) })).toMatch(/REDIS_URL: CACHE=redis needs the whole address/)
      expect(messageOf({ CACHE: 'redis', REDIS_URL: url ?? '' })).not.toContain('my-secret')
    })

  it.each(['', 'shop@'])('put REDIS_PASSWORD into the address redis://%slocalhost, where it means the same to the package', async (user) => {
    for (const password of ['simple', 'a@b:c/d?e#f%41 g', `$HOME "x" 'y' \\ ő!()*`]) {
      const url = read({ CACHE: 'redis', REDIS_URL: `redis://${user}localhost:6379/1`, REDIS_PASSWORD: password }).cache.redis?.url ?? ''
      const { credentialsProvider, database, socket } = createClient({ url }).options ?? {}
      expect(credentialsProvider?.type === 'async-credentials-provider' && await credentialsProvider.credentials()).toEqual({ username: user ? 'shop' : undefined, password })
      expect({ database, ...socket }).toMatchObject({ database: 1, host: 'localhost', port: 6379 })
    }
  })

  it('refuse a password of Redis in two places, without repeating it', () => {
    for (const other of ['my-secret', 'my-secret-2']) {
      const message = messageOf({ CACHE: 'redis', REDIS_URL: 'redis://:my-secret@localhost', REDIS_PASSWORD: other })
      expect(message).toMatch(/\n {2}REDIS_PASSWORD: REDIS_URL has a password too\./)
      expect(message).not.toContain('my-secret')
    }
    // Only the wrong address is told, because it cannot say whether it has a password.
    expect(messageOf({ CACHE: 'redis', REDIS_URL: 'http://:my-secret@localhost', REDIS_PASSWORD: 'my-secret' })).toMatch(/^Wrong settings:\n {2}REDIS_URL: [^\n]+$/)
  })

  it('take a start for the keys in Redis that is safe', () => {
    for (const prefix of ['a', 'my-shop', 'shops:first_1.test', 'x'.repeat(64)]) {
      expect(read({ CACHE: 'redis', REDIS_URL: 'redis://localhost', REDIS_PREFIX: prefix }).cache.redis?.prefix).toBe(prefix)
    }
    for (const prefix of ['my shop', 'shop:', ':shop', 'a::b', 'shop*', '{shop}', 'bögre', 'shop\n', 'x'.repeat(65)]) {
      expect(() => read({ REDIS_PREFIX: prefix }), prefix).toThrow('REDIS_PREFIX: Write')
    }
  })

  it('take a made-up secret of the webhook with test keys, and a real one with live keys', () => {
    expect(readConfig({ ...stripe, STRIPE_WEBHOOK_SECRET: 'whsec_none' }).stripe.webhookSecret).toBe('whsec_none')
    const live = { STRIPE_SECRET_KEY: 'sk_live_1', STRIPE_PUBLISHABLE_KEY: 'pk_live_1', STRIPE_WEBHOOK_SECRET: `whsec_${'a'.repeat(32)}` }
    expect(readConfig(live).stripe.secretKey).toBe('sk_live_1')
  })

  it('know when strangers can open the shop', () => {
    const isOnline = (NODE_ENV: string, PUBLIC_URL: string) => readConfig({ ...stripe, NODE_ENV, PUBLIC_URL }).isOnline
    expect(isOnline('production', 'https://shop.example')).toBe(true)
    for (const host of ['localhost', '127.0.0.1', '[::1]']) expect(isOnline('production', `http://${host}:8080`)).toBe(false)
    expect(isOnline('development', 'https://shop.example')).toBe(false)
  })

  it('never repeat a secret in the message', () => {
    expect(() => readConfig({ ...stripe, STRIPE_SECRET_KEY: 'my-secret' })).toThrow(/^(?!.*my-secret)/s)
  })
  it('tell all problems at once, one line for each, and never a value', () => {
    // Every setting is wrong, and so is each pair that has to fit together although something else of its topic is wrong too.
    const wrong = {
      STRIPE_SECRET_KEY: 'sk_live_my-secret', STRIPE_PUBLISHABLE_KEY: 'pk_test_my-secret', STRIPE_WEBHOOK_SECRET: 'my-secret', STRIPE_API_URL: 'my-secret',
      SMTP_URL: 'smtp://my-secret', SMTP_HOST: 'smtp://my-secret', SMTP_PORT: 'my-secret', SMTP_SECURITY: 'my-secret', SMTP_USER: 'my-secret', SMTP_TIMEOUT: 'my-secret',
      MAIL_FROM: 'my-secret',
      NODE_ENV: 'my-secret', PORT: 'my-secret', PUBLIC_URL: 'my-secret', TRUST_PROXY: 'my-secret', LOG_LEVEL: 'my-secret', MONGODB_URI: 'my-secret',
      SHOP_NAME: 'my-secret'.repeat(10), SHOP_COUNTRIES: 'my-secret', SHOP_SHIPPING_FEE: 'my-secret', SHOP_FREE_SHIPPING_FROM: 'my-secret', SHOP_TAX_PERCENT: 'my-secret',
      SHOP_KEEP_ORDER_DATA_YEARS: 'my-secret', SHOP_RESERVATION_MINUTES: 'my-secret', SHOP_LOW_STOCK: 'my-secret', SHOP_ALERT_EMAIL: 'my-secret',
      STORAGE: 'my-secret',
      PICTURE_MAX_MB: 'my-secret', PICTURE_PART_SIZE: 'my-secret', PICTURE_MAX_MEGAPIXELS: 'my-secret', PICTURES_PER_PRODUCT: 'my-secret',
      SESSION_LIFETIME: 'my-secret', RESET_LINK_LIFETIME: 'my-secret', EMAIL_LINK_LIFETIME: 'my-secret',
      ...Object.fromEntries(Object.keys(LIMITS).map((name) => [name, 'my-secret'])),
      CACHE: 'my-secret', CACHE_MAX_SIZE: 'my-secret', REDIS_PREFIX: 'my-secret:', CACHE_CATALOG_LIFETIME: 'my-secret',
    }
    const message = messageOf(wrong)
    const named = [...message.matchAll(/^ {2}(\w+): .+\.$/gm)].map(([, name]) => name)
    expect(named.toSorted()).toEqual([...Object.keys(wrong).filter((name) => name !== 'SMTP_USER' && name !== 'STRIPE_SECRET_KEY' && name !== 'STRIPE_PUBLISHABLE_KEY'), 'SMTP_PASSWORD'].toSorted())
    expect(message).toMatch(/STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY: One is a live key/)
    expect(message).not.toContain('my-secret')
    expect(messageOf({ SHOP_CURRENCY: 'my-secret' })).toMatch(/SHOP_CURRENCY: Write one of aud, .*usd\.$/)
  })

  it('end the start of a program with these sentences alone', async () => {
    const server = spawn(process.execPath, [join(import.meta.dirname, '../../src/main.ts')], {
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...stripe, SMTP_URL: 'smtps://shop:my-secret@mail.example.com', PORT: 'x' },
    })
    let output = ''
    for (const stream of [server.stdout, server.stderr]) stream.on('data', (data) => { output += String(data) })
    expect(await new Promise((resolve) => server.once('close', resolve))).toBe(1)
    expect(output.trim().split('\n').map((line) => line.trim().replace(/:.*/, ''))).toEqual(['Wrong settings', 'SMTP_URL', 'PORT'])
    expect(output).toContain('Write SMTP_HOST, SMTP_PORT, SMTP_SECURITY, SMTP_USER and SMTP_PASSWORD instead')
    expect(output).not.toContain('my-secret')
  })
})

const messageOf = (env: Record<string, string>): string => {
  try {
    read(env)
  } catch (error) {
    return error instanceof Error ? error.message : ''
  }
  return ''
}

describe('the mail server', () => {
  it.each(MAIL_TABLE)('with $env is $expected', ({ env, expected }) => {
    expect(read(env).mail).toMatchObject(expected)
  })

  it.each([
    [{ SMTP_HOST: 'mail.example.com', SMTP_SECURITY: 'tls' }, { port: 465, security: 'tls' }],
    [{ SMTP_HOST: 'mail.example.com', SMTP_SECURITY: 'none' }, { port: 25, security: 'none' }],
    [{ SMTP_HOST: 'mail.example.com', SMTP_PORT: '465', SMTP_SECURITY: 'starttls' }, { port: 465, security: 'starttls' }],
    [{ SMTP_HOST: 'mail.example.com', SMTP_PORT: '', SMTP_SECURITY: '', SMTP_USER: '', SMTP_PASSWORD: '' }, { port: 587, security: 'starttls', auth: null }],
    [{ SMTP_HOST: 'LOCALHOST' }, { host: 'localhost', port: 1025, security: 'none' }],
    [{ SMTP_HOST: '127.0.0.1' }, { port: 1025, security: 'none' }],
    [{ SMTP_HOST: '::1' }, { port: 1025, security: 'none' }],
    [{ SMTP_HOST: 'mailbox', SMTP_PORT: '25' }, { port: 25, security: 'none' }],
    [{ SMTP_HOST: 'mailbox', SMTP_PORT: '465' }, { port: 465, security: 'tls' }],
    [{ SMTP_HOST: 'mailbox', SMTP_SECURITY: 'starttls' }, { port: 1025, security: 'starttls' }],
    [{ SMTP_USER: 'a', SMTP_PASSWORD: 'b' }, { host: 'localhost', security: 'none', auth: { user: 'a', password: 'b' } }],
  ])('with %j is %j', (env, expected) => {
    expect(read(env).mail).toMatchObject(expected)
  })

  it.each([
    [{ SMTP_USER: 'my-secret' }, /SMTP_PASSWORD: It is missing/],
    [{ SMTP_PASSWORD: 'my-secret' }, /SMTP_USER: It is missing/],
    [{ SMTP_HOST: 'mail.example.com', SMTP_SECURITY: 'none', SMTP_USER: 'my-secret', SMTP_PASSWORD: 'my-secret' }, /SMTP_SECURITY: .*can read the password/],
    [{ SMTP_URL: 'smtps://my-secret:my-secret@mail.example.com' }, /SMTP_URL: It is not used any more. Write SMTP_HOST, SMTP_PORT, SMTP_SECURITY, SMTP_USER and SMTP_PASSWORD/],
    [{ SMTP_HOST: 'smtps://my-secret' }, /SMTP_HOST: Write only the name/],
    [{ SMTP_HOST: 'mail.example.com:587' }, /SMTP_HOST: Write only the name/],
    [{ SMTP_PORT: '0' }, /SMTP_PORT/],
    [{ SMTP_PORT: '65536' }, /SMTP_PORT/],
    [{ SMTP_SECURITY: 'ssl' }, /SMTP_SECURITY: Write starttls, tls or none/],
  ])('refuses %j', (env, message) => {
    expect(messageOf(env)).toMatch(message)
    expect(messageOf(env)).not.toContain('my-secret')
  })

  it.each(['shop@example.com', 'My shop <shop@example.com>', '"Shop, Ltd" <shop@example.com>', 'Bolt <info@bögre.example>'])('sends as %s', (from) => {
    expect(read({ MAIL_FROM: from }).mail.from).toBe(from)
  })

  it.each(['My shop', 'shop.example.com', 'shop@', 'a@example.com, b@example.com', 'My shop\nBcc: b@example.com <a@example.com>'])('does not send as %j', (from) => {
    expect(() => read({ MAIL_FROM: from })).toThrow(/MAIL_FROM: Write one address, or a name with an address/)
  })

  it.each(PASSWORDS)('gets the password %j as it is, with the line that .env.example advises', ({ password, line }) => {
    expect(read({ SMTP_USER: 'shop', ...parseEnv(line) }).mail.auth?.password).toBe(password)
  })
})

const [SECOND, MINUTE, HOUR, DAY] = [1_000, 60_000, 60 * 60_000, 24 * 60 * 60_000]
const MEGABYTE = 1024 * 1024

describe('a setting with a range', () => {
  it.each<[string, (config: Config) => number, { standard: number; border: [string, number][]; wrong: string[] }]>([
    ['SMTP_TIMEOUT', ({ mail }) => mail.timeout, { standard: 30 * SECOND, border: [['5s', 5 * SECOND], ['5m', 5 * MINUTE]], wrong: ['4s', '301s', '30'] }],
    ['SESSION_LIFETIME', ({ accounts }) => accounts.sessionLifetime, { standard: 30 * DAY, border: [['1h', HOUR], ['365d', 365 * DAY]], wrong: ['59m', '366d', '30', '30 d', '1.5h', '-1d', '1w'] }],
    ['RESET_LINK_LIFETIME', ({ accounts }) => accounts.resetLinkLifetime, { standard: HOUR, border: [['5m', 5 * MINUTE], ['24h', DAY], ['90m', 90 * MINUTE]], wrong: ['4m', '25h'] }],
    ['EMAIL_LINK_LIFETIME', ({ accounts }) => accounts.emailLinkLifetime, { standard: DAY, border: [['15m', 15 * MINUTE], ['7d', 7 * DAY]], wrong: ['14m', '8d'] }],
    ['PICTURE_MAX_MB', ({ pictures }) => pictures.maxMb, { standard: 8, border: [['1', 1], ['50', 50]], wrong: ['0', '51', '1.5', '8MB'] }],
    ['PICTURE_PART_SIZE', ({ pictures }) => pictures.partSize, {
      standard: 900 * 1024, border: [['256kb', 256 * 1024], ['20mb', 20 * 1024 * 1024]], wrong: ['255kb', '21mb', '900', '0.9mb'],
    }],
    ['PICTURE_MAX_MEGAPIXELS', ({ pictures }) => pictures.maxMegapixels, { standard: 50, border: [['1', 1], ['100', 100]], wrong: ['0', '101'] }],
    ['PICTURES_PER_PRODUCT', ({ pictures }) => pictures.perProduct, { standard: 8, border: [['1', 1], ['30', 30]], wrong: ['0', '31'] }],
    ['SHOP_RESERVATION_MINUTES', ({ shop }) => shop.reservationMinutes, { standard: 30, border: [['5', 5], ['120', 120]], wrong: ['4', '121', '30m'] }],
    ['CACHE_MAX_SIZE', ({ cache }) => cache.maxSize, { standard: 64 * MEGABYTE, border: [['1mb', MEGABYTE], ['1024kb', MEGABYTE], ['1gb', 1024 * MEGABYTE]], wrong: ['1023kb', '1025mb', '64', '64 mb', '64m', '1.5gb', '-1mb'] }],
    ['CACHE_CATALOG_LIFETIME', ({ cache }) => cache.catalogLifetime, { standard: 30 * SECOND, border: [['0s', 0], ['1h', HOUR]], wrong: ['0', '61m', '-1s'] }],
    ['SHOP_LOW_STOCK', ({ shop }) => shop.lowStock, { standard: 5, border: [['0', 0], ['1000', 1_000]], wrong: ['-1', '1001'] }],
  ])('%s has its default, takes the borders and refuses the rest', (name, valueOf, { standard, border, wrong }) => {
    expect(valueOf(read({}))).toBe(standard)
    expect(valueOf(read({ [name]: '' }))).toBe(standard)
    for (const [text, value] of border) expect(valueOf(read({ [name]: text }))).toBe(value)
    for (const text of wrong) expect(() => read({ [name]: text }), text).toThrow(`${name}: Write`)
  })
})

/** The rule that each setting belongs to, its default, and how many times are allowed at most. Those for 100 times need a longer window. */
const LIMITS: Record<string, [keyof Config['limits'], limit: number, window: number, max: number]> = {
  LIMIT_LOGIN: ['login', 10, 15 * MINUTE, 100],
  LIMIT_LOGIN_ADDRESS: ['loginAddress', 100, 15 * MINUTE, 100],
  LIMIT_LOGIN_ACCOUNT: ['loginAccount', 100, HOUR, 100],
  LIMIT_PASSWORD: ['password', 10, 15 * MINUTE, 100],
  LIMIT_EMAIL_LINK: ['emailLink', 20, HOUR, 100],
  LIMIT_EMAIL_LINK_MAILBOX: ['emailLinkMailbox', 3, HOUR, 100],
  LIMIT_EMAIL_TOKEN: ['emailToken', 20, HOUR, 100],
  LIMIT_PASSWORD_RESET: ['passwordReset', 5, HOUR, 100],
  LIMIT_PASSWORD_RESET_ADDRESS: ['passwordResetAddress', 20, HOUR, 100],
  LIMIT_PASSWORD_RESET_ACCOUNT: ['passwordResetAccount', 3, HOUR, 100],
  LIMIT_RESET_TOKEN: ['resetToken', 20, HOUR, 100],
  LIMIT_WITHDRAWAL: ['withdrawal', 10, 15 * MINUTE, 100],
  LIMIT_WITHDRAWAL_MAILBOX: ['withdrawalMailbox', 20, 15 * MINUTE, 100],
  LIMIT_ORDER: ['order', 30, HOUR, 100_000],
  LIMIT_PAYMENT: ['payment', 60, MINUTE, 100_000],
}

describe('a limit', () => {
  it('has a setting for every rule', () => {
    expect(Object.values(LIMITS).map(([rule]) => rule).toSorted()).toEqual(Object.keys(read({}).limits).toSorted())
  })

  it.each(Object.entries(LIMITS))('%s has its default, takes the borders and refuses the rest', (name, [rule, limit, window, max]) => {
    const limitOf = (text: string) => read({ [name]: text }).limits[rule]
    expect(limitOf('')).toEqual({ limit, window })
    const [shortest, tooShort] = max === 100 ? [15, '14m'] : [1, '59s']
    expect(limitOf(`${max}/${shortest}m`)).toEqual({ limit: max, window: shortest * MINUTE })
    expect(limitOf('1/24h')).toEqual({ limit: 1, window: DAY })
    for (const text of [`${max + 1}/1h`, '0/1h', `5/${tooShort}`, '5/25h', '5', '/1h', '5/', '-5/1h', '5 / 1h', '5/1h/2']) {
      expect(() => limitOf(text), text).toThrow(new RegExp(`${name}: Write how often .* At most ${max} times, in ${shortest}m to 24h`))
    }
  })
})

describe('the documentation', () => {
  const readDoc = (path: string) => readFileSync(join(import.meta.dirname, '../../..', path), 'utf8')
  const example = readDoc('.env.example')
  const lines = [...example.matchAll(/^#?([A-Z][A-Z0-9_]+)=(.*)$/gm)].map(([, name = '', value = '']) => ({ name, value }))

  it('shows the default of every setting in .env.example', () => {
    // These have no default. The line shows what somebody could write.
    const withoutDefault = ['SHOP_FREE_SHIPPING_FROM']
    const shown = lines.filter(({ name, value }) => value !== '' && !withoutDefault.includes(name)).map(({ name, value }) => `${name}=${value}`).join('\n')
    expect(read(parseEnv(shown))).toEqual(read({}))
  })

  it('has the same settings in the same order in .env.example and docs/deployment.md', () => {
    const [, tables = ''] = /^## Settings$(.*?)^## /ms.exec(readDoc('docs/deployment.md')) ?? []
    const rows = [...tables.matchAll(/^\| (`[A-Z].*?) \|/gm)].flatMap(([, cell = '']) => [...cell.matchAll(/`(\w+)`/g)].map(([, name]) => name))
    expect(rows).toEqual(lines.map(({ name }) => name))
    expect(rows).toEqual(expect.arrayContaining([...Object.keys(LIMITS), 'SMTP_HOST', 'SESSION_LIFETIME', 'PICTURE_MAX_MB', 'SHOP_LOW_STOCK']))
  })
})
