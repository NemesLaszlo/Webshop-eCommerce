import { GenericContainer, Wait } from 'testcontainers'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  interface ProvidedContext {
    mongoUri: string
  }
}

/** One MongoDB for the whole run. Every test file has its own database in it. */
export default async function setup(project: TestProject): Promise<() => Promise<unknown>> {
  const { uri, stop } = await startMongo()
  project.provide('mongoUri', uri)
  return stop
}

/** The one in TEST_MONGODB_URI, or a new one in Docker. It is a replica set of one, because transactions need it. */
export async function startMongo(): Promise<{ uri: string; stop: () => Promise<unknown> }> {
  const { TEST_MONGODB_URI: given } = process.env
  if (given) return { uri: given, stop: () => Promise.resolve() }
  const container = await new GenericContainer('mongo:8')
    .withCommand(['--replSet', 'rs0', '--bind_ip_all'])
    .withTmpFs({ '/data/db': 'rw' })
    .withExposedPorts(27017)
    .withWaitStrategy(Wait.forLogMessage(/Waiting for connections/))
    .start()
  const script = "rs.initiate({_id:'rs0',members:[{_id:0,host:'localhost:27017'}]}); while (!db.hello().isWritablePrimary) sleep(50)"
  const { exitCode, output } = await container.exec(['mongosh', '--quiet', '--eval', script])
  if (exitCode !== 0) throw new Error(`The replica set did not start: ${output}`)
  return { uri: `mongodb://${container.getHost()}:${container.getMappedPort(27017)}/?directConnection=true`, stop: () => container.stop() }
}
