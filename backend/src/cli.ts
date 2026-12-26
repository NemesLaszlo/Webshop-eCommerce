import { DEMO_PASSWORD } from './accounts/demoAccounts.ts'
import { readConfig } from './config.ts'
import { Database } from './database/database.ts'
import { migrate } from './database/migrations.ts'
import { createLog } from './log.ts'
import { seed } from './seed.ts'
import { createServices } from './services.ts'
import { openFileStore } from './storage/fileStore.ts'

const HELP = `Commands for the shop:
  migrate         brings the database up to date. The server also does it when it starts
  seed            fills an empty shop with demo products and accounts
  admin <email>   makes an existing account an admin`

const [command, argument] = process.argv.slice(2)
if (!command || !['migrate', 'seed', 'admin'].includes(command) || (command === 'admin' && !argument)) {
  console.log(HELP)
  process.exit(command ? 1 : 0)
}

const config = readConfig(process.env)
const log = createLog({ ...config, logLevel: 'warn' })
const files = await openFileStore(config.storage)
const database = await Database.connect(config.mongoUri)
const services = createServices({ database, files, config, log })
try {
  await migrate(database, files, log)
  if (command === 'seed') {
    if (config.isOnline) {
      throw new Error('The password of the demo accounts is public, so they are not for a shop that is online.')
    }
    await seed(database, services, config)
    console.log(`Done. Sign in as admin@example.com or anna@example.com, with the password ${DEMO_PASSWORD}`)
  }
  if (command === 'admin' && argument) {
    const { matchedCount } = await database.users.updateOne({ email: argument.trim().toLowerCase() }, { $set: { role: 'admin' } })
    if (matchedCount === 0) throw new Error('There is no account with this address. Register in the shop first, and open the link in the email.')
    console.log('Done. The account is an admin now.')
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  services.mails.close()
  await database.close()
}
