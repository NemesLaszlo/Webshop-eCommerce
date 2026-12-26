import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest'
import { Database } from '../src/database/database.ts'
import { createLog } from '../src/log.ts'

/** Passes everything on to the database of the tests, but can leave a new connection without an answer, or all of them. */
async function openProxy() {
  const target = new URL(inject('mongoUri'))
  const sockets = new Set<Socket>()
  /** The connections to the database, each with the one that gets its answers. */
  const answers = new Map<Socket, Socket>()
  let isNextIgnored = false
  const server = createServer((socket) => {
    sockets.add(socket.on('error', () => {}))
    if (isNextIgnored) {
      isNextIgnored = false
      return
    }
    const upstream = connect(Number(target.port), target.hostname).on('error', () => socket.destroy())
    sockets.add(upstream)
    answers.set(upstream, socket)
    socket.on('close', () => {
      upstream.destroy()
      answers.delete(upstream)
    })
    socket.pipe(upstream).pipe(socket)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const uri = new URL(target)
  uri.host = `127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    uri: uri.href,
    ignoreNext: () => { isNextIgnored = true },
    holdAnswers: () => answers.forEach((socket, upstream) => void upstream.unpipe(socket)),
    sendAnswers: () => answers.forEach((socket, upstream) => void upstream.pipe(socket)),
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

describe('a new connection to the database that gets no answer', () => {
  const lines: string[] = []
  const times: number[] = []
  let proxy: Awaited<ReturnType<typeof openProxy>>
  let database: Database

  // Not a whole shop: its migrations open more connections than the test can count.
  beforeAll(async () => {
    proxy = await openProxy()
    const log = createLog({ logLevel: 'info', isProduction: true }, { write: (line) => void lines.push(line) })
    database = await Database.connect(proxy.uri, log)
    const read = () => database.users.findOne({})
    await read()
    proxy.ignoreNext()
    // One of them takes the open connection, the other one needs a new one.
    await Promise.all([1, 2].map(async () => {
      const start = performance.now()
      await read()
      times.push(performance.now() - start)
    }))
  })

  afterAll(async () => {
    await database.close()
    await proxy.close()
  })

  it('holds up a request for a few seconds only', () => {
    expect(Math.max(...times)).toBeLessThan(8_000)
  })

  it('writes one warning, without the address', () => {
    expect(lines.map((line) => JSON.parse(line) as object)).toMatchObject([
      { level: 40, error: 'MongoNetworkTimeoutError', connectionId: 2, msg: 'A new connection to the database failed' },
    ])
    expect(lines.join('')).not.toMatch(/127\.0\.0\.1|mongodb:/)
  })
})

describe('a ping', () => {
  let proxy: Awaited<ReturnType<typeof openProxy>>
  let database: Database

  beforeEach(async () => {
    proxy = await openProxy()
    database = await Database.connect(proxy.uri, createLog({ logLevel: 'silent', isProduction: true }))
    await database.ping()
  })

  afterEach(async () => {
    await database.close()
    await proxy.close()
  })

  /** How long it takes until a ping fails. */
  async function failingPing(): Promise<number> {
    const start = performance.now()
    await expect(database.ping()).rejects.toThrow()
    return performance.now() - start
  }

  it('gives up when an open connection is silent, and works again with the database', async () => {
    proxy.holdAnswers()
    expect(await failingPing()).toBeLessThan(4_000)
    proxy.sendAnswers()
    await database.ping()
  })

  it('gives up as fast when there is no database', async () => {
    await proxy.close()
    // This one notices that its connection is gone. The next one waits for a database.
    await failingPing()
    expect(await failingPing()).toBeLessThan(4_000)
  })
})
