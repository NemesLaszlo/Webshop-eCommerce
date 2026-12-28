import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import { Errors } from '../../errors.ts'

/** The cost that OWASP recommends for scrypt with 32 MiB of memory. It is stored with each hash, so it can be raised later. */
const COST = { N: 2 ** 15, r: 8, p: 3 }
const KEY_LENGTH = 32

/**
 * Node has four threads for hashes, and pictures, files and DNS need them too. So hashes take two at a time, and the others wait here
 * and not in front of the threads. When too many wait, a quick refusal is better than an answer after minutes.
 */
const MAX_RUNNING = 2
const MAX_WAITING = 20
let running = 0
const waiting: (() => void)[] = []

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running < MAX_RUNNING) running++
  else if (waiting.length < MAX_WAITING) await new Promise<void>((resolve) => waiting.push(resolve))
  else throw Errors.tooManyRequests()
  try {
    return await work()
  } finally {
    // Whoever is next takes over the place, so nobody can get in between.
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}

const derive = (password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> =>
  inTurn(() => new Promise((resolve, reject) => {
    // The same password can be typed in two forms in Unicode. NFKC makes them equal.
    scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, { ...options, maxmem: 128 * 1024 * 1024 }, (error, key) => (error ? reject(error) : resolve(key)))
  }))

const format = (salt: Buffer, key: Buffer): string => ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$')

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return format(salt, await derive(password, salt, COST))
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const [algorithm, N, r, p, salt = '', key = ''] = hash.split('$')
  if (algorithm !== 'scrypt') throw new Error('Unknown password hash')
  const actual = await derive(password, Buffer.from(salt, 'base64'), { N: Number(N), r: Number(r), p: Number(p) })
  return timingSafeEqual(actual, Buffer.from(key, 'base64'))
}

/** Its key is random and was not made from a password. */
const UNKNOWN_USER_HASH = format(randomBytes(16), randomBytes(KEY_LENGTH))

/** Takes as long as a real check. Otherwise the time of the answer would tell which email addresses have an account. */
export async function verifyForUnknownUser(password: string): Promise<false> {
  await verifyPassword(password, UNKNOWN_USER_HASH)
  return false
}
