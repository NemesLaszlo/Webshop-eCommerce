import { execFile } from 'node:child_process'
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { readConfig } from '../../src/config.ts'
import { MAIL_TABLE, PASSWORDS } from '../support/mailSettings.ts'

/** A copy of compose.yaml with a made-up .env next to it. The real one is never read, because Compose prints what is in it. */
let folder: string
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'webshop-compose-'))
  await copyFile(join(import.meta.dirname, '../../../compose.yaml'), join(folder, 'compose.yaml'))
})
afterAll(() => rm(folder, { recursive: true }))

/** What Docker Compose makes of its file with these lines in .env. Nothing is started. */
async function servicesWith(lines: string[]) {
  await writeFile(join(folder, '.env'), ['STRIPE_SECRET_KEY=sk_test_1', 'STRIPE_PUBLISHABLE_KEY=pk_test_1', 'STRIPE_WEBHOOK_SECRET=whsec_1', ...lines].join('\n'))
  // Compose prefers the variables of the shell, so those of whoever runs the tests stay out.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(SMTP|MAIL|COMPOSE|PUBLIC|MONGODB|CACHE|REDIS)(_|$)/.test(name)))
  const { stdout } = await promisify(execFile)('docker', ['compose', 'config', '--format', 'json'], { cwd: folder, env })
  return (JSON.parse(stdout) as { services: { shop: { environment: Record<string, string> }; redis?: { command: string[] } } }).services
}

/** What the server gets from Docker Compose with these lines in .env. */
async function settingsWith(lines: string[]) {
  const services = await servicesWith(lines)
  // It prints a $ as $$, so that its output could be a Compose file again.
  return readConfig(Object.fromEntries(Object.entries(services.shop.environment).map(([name, value]) => [name, value.replaceAll('$$', '$')])))
}

it.each(MAIL_TABLE)('Docker Compose passes $env on as $expected', async ({ env, expected }) => {
  const lines = Object.entries(env).map(([name, value]) => `${name}=${value}`)
  expect((await settingsWith(lines)).mail).toMatchObject({ ...expected, host: expected.host.replace('localhost', 'mailbox') })
})

it('Docker Compose passes a password on as it is', async () => {
  for (const { password, line } of PASSWORDS) expect((await settingsWith(['SMTP_USER=shop', line])).mail.auth?.password).toBe(password)
})

it('an old SMTP_URL in .env stops the start in Docker too', async () => {
  await expect(settingsWith(['SMTP_URL=smtps://shop:my-secret@mail.example.com'])).rejects.toThrow(/SMTP_URL: It is not used any more/)
})

it('Docker Compose needs only CACHE=redis for its own Redis, and takes another address', async () => {
  expect((await settingsWith([])).cache.redis).toBeNull()
  expect((await settingsWith(['CACHE=redis'])).cache.redis?.url).toBe('redis://redis:6379')
  expect((await settingsWith(['CACHE=redis', 'REDIS_URL=rediss://redis.example.com'])).cache.redis?.url).toBe('rediss://redis.example.com')
})

it('Docker Compose gives REDIS_PASSWORD to the shop and to its own Redis', async () => {
  const [password, line] = ['a@b $x #1', "REDIS_PASSWORD='a@b $x #1'"]
  const { redis } = (await settingsWith(['CACHE=redis', line])).cache
  expect(decodeURIComponent(new URL(redis?.url ?? '').password)).toBe(password)
  expect((await servicesWith(['COMPOSE_PROFILES=redis', line])).redis?.command).toEqual(expect.arrayContaining(['--requirepass', password.replaceAll('$', '$$$$')]))
  expect((await servicesWith(['COMPOSE_PROFILES=redis'])).redis?.command).toEqual(expect.arrayContaining(['--requirepass', '']))
})
