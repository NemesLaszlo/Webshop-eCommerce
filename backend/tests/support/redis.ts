import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { GenericContainer, Wait } from 'testcontainers'

/** A new Redis in Docker. */
export async function startRedis(): Promise<{ url: string; stop: () => Promise<unknown> }> {
  const container = await new GenericContainer('redis:8-alpine')
    .withCommand(['redis-server', '--save', ''])
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
    .start()
  return { url: `redis://${container.getHost()}:${container.getMappedPort(6379)}`, stop: () => container.stop() }
}

/** The way to a Redis, which a test can cut. For the shop it looks as if Redis itself stopped, and it comes back at the same address. */
export class RedisLine {
  private readonly target: URL
  private readonly sockets = new Set<Socket>()
  private server: Server | null = null
  private port = 0
  private isFrozen = false

  private constructor(target: string) {
    this.target = new URL(target)
  }

  static async open(target: string): Promise<RedisLine> {
    const line = new RedisLine(target)
    await line.restore()
    return line
  }

  get url(): string {
    return `redis://127.0.0.1:${this.port}`
  }

  async restore(): Promise<void> {
    this.isFrozen = false
    const server = createServer((client) => {
      const redis = connect(Number(this.target.port), this.target.hostname)
      for (const [from, to] of [[client, redis], [redis, client]] as const) {
        this.sockets.add(from)
        from.on('data', (data) => this.isFrozen || to.write(data))
        from.on('error', () => {})
        from.on('close', () => to.destroy())
      }
    })
    this.server = server
    await new Promise<void>((resolve) => server.listen(this.port, '127.0.0.1', resolve))
    this.port = (server.address() as AddressInfo).port
  }

  async cut(): Promise<void> {
    const { server } = this
    this.server = null
    for (const socket of this.sockets) socket.destroy()
    this.sockets.clear()
    if (server) await new Promise((resolve) => server.close(resolve))
  }

  /** Every connection stays open, also new ones, but nothing comes through any more. */
  freeze(): void {
    this.isFrozen = true
  }
}
