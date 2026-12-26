import { createServer, type AddressInfo } from 'node:net'

/** A mail server that answers "250 ok" to everything but what `answers` holds, by the start of the command. It remembers the commands. */
export async function openFakeServer(answers: Record<string, string> = {}, greeting = '220 ready\r\n') {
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
