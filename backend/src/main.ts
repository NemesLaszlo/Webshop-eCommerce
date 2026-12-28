import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { createApp } from './app.ts'
import { readConfigOrExit } from './config.ts'
import { Database } from './database/database.ts'
import { migrate } from './database/migrations.ts'
import { createLog } from './log.ts'
import { blockDemoAccounts } from './services/accounts/demoAccounts.ts'
import { openCache } from './services/cache/cache.ts'
import { JobRunner } from './services/jobs/jobRunner.ts'
import { warnAboutMissingProxy } from './services/limits/proxyWarning.ts'
import { warnAboutTestMailbox } from './services/mail/testMailbox.ts'
import { openFileStore } from './services/storage/fileStore.ts'
import { createJobs, createServices } from './services.ts'

/** compose.yaml lets Docker wait 10 seconds before it kills the container. */
const STOP_TIMEOUT = 8_000

const config = readConfigOrExit()
const log = createLog(config)
warnAboutTestMailbox(config, log)
warnAboutMissingProxy(config, log)

const files = await openFileStore(config.storage)
const cache = await openCache(config, log)
const database = await Database.connect(config.mongoUri, log)
await migrate(database, files, log)

const services = createServices({ database, files, cache, config, log })
await blockDemoAccounts({ database, isOnline: config.isOnline, sessions: services.sessions, log })
const webRoot = resolve(process.env.WEB_ROOT ?? resolve(import.meta.dirname, '../../frontend/dist'))
const server = createServer(createApp({ database, config, services, log, webRoot }))
const jobs = new JobRunner(database, log)

server.listen(config.port, () => {
  log.info({ port: config.port, publicUrl: config.publicUrl.href }, 'The shop is open')
  jobs.start(createJobs(services))
})
server.on('error', (error) => {
  log.fatal({ err: error }, 'The server could not start')
  process.exit(1)
})

let isStopping = false
/** Finishes what is running, so that an update of the shop breaks no order. */
async function stop(signal: string): Promise<void> {
  if (isStopping) return
  isStopping = true
  log.info({ signal }, 'The shop closes')
  setTimeout(() => {
    log.warn('Something did not finish in time')
    process.exit(1)
  }, STOP_TIMEOUT).unref()
  await new Promise((done) => server.close(done))
  await jobs.stop()
  services.mails.close()
  cache.close()
  await database.close()
  log.info('Closed')
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
