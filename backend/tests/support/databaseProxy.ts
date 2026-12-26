import { connect, createServer, type AddressInfo, type Socket } from 'node:net'

export type DatabaseProxy = Awaited<ReturnType<typeof openProxy>>

/** Passes everything on to the database at `mongoUri`, but can leave a new connection without an answer, or all of them. */
export async function openProxy(mongoUri: string) {
  const target = new URL(mongoUri)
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
