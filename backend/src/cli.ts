import { emailSchema } from '@webshop/shared'
import { readConfigOrExit } from './config.ts'
import { Database } from './database/database.ts'
import { migrate } from './database/migrations.ts'
import { createLog } from './log.ts'
import { seed } from './seed.ts'
import { DEMO_PASSWORD } from './services/accounts/demoAccounts.ts'
import { openCache } from './services/cache/cache.ts'
import { sendTestEmail } from './services/mail/testEmail.ts'
import { describe } from './services/orders/testOrder.service.ts'
import { openFileStore } from './services/storage/fileStore.ts'
import { createServices } from './services.ts'
import { isTestMailbox } from './settings/mail.ts'

const HELP = `Commands for the shop:
  migrate                brings the database up to date. The server also does it when it starts
  seed                   fills an empty shop with demo products and accounts
  admin <email>          makes an existing account an admin
  test-email <address>   sends one email with the settings of the mail server, and says what is wrong with them
  check-stripe           says whether Stripe is set up right, also with live keys. It charges nobody
  delete-test-orders     says which orders of test keys and of the demo data it would delete. With --yes, it deletes them

All but test-email bring the database up to date first.`

const COMMANDS = ['migrate', 'seed', 'admin', 'test-email', 'check-stripe', 'delete-test-orders']
const WITH_ADDRESS = ['admin', 'test-email']
const [command, argument] = process.argv.slice(2)
// A mistyped --yes must not look like a harmless run.
const isMistyped = command === 'delete-test-orders' && argument !== undefined && argument !== '--yes'
if (!command || !COMMANDS.includes(command) || (WITH_ADDRESS.includes(command) && !argument) || isMistyped) {
  console.log(HELP)
  process.exit(command ? 1 : 0)
}

const config = readConfigOrExit()
// Before anything is opened: a mail server can be tried out while the database is not there yet.
if (command === 'test-email') {
  const { data: address } = emailSchema.safeParse(argument)
  const problem = address ? await sendTestEmail(config.mail, config.shop.name, address) : 'This is not an email address.'
  if (problem) {
    console.error(problem)
    process.exit(1)
  }
  const { host } = config.mail
  console.log(isTestMailbox(host)
    ? `Done. ${host} took the email. If that is the test mailbox, nobody gets an email until SMTP_HOST names a real mail server.`
    : `Done. ${host} took the email. If it does not arrive, look into the spam folder.`)
  process.exit()
}

const log = createLog({ ...config, logLevel: 'warn' })
const files = await openFileStore(config.storage)
const database = await Database.connect(config.mongoUri, log)
const cache = await openCache(config, log)
const services = createServices({ database, files, cache, config, log })
try {
  await migrate(database, files, log)
  if (command === 'seed') {
    if (config.isOnline) {
      throw new Error('The password of the demo accounts is public, so they are not for a shop that is online.')
    }
    await seed(database, services, config.shop)
    console.log(`Done. Sign in as admin@example.com or anna@example.com, with the password ${DEMO_PASSWORD}`)
  }
  if (command === 'admin' && argument) {
    const { matchedCount } = await database.users.updateOne({ email: argument.trim().toLowerCase() }, { $set: { role: 'admin' } })
    if (matchedCount === 0) throw new Error('There is no account with this address. Register in the shop first, and open the link in the email.')
    console.log('Done. The account is an admin now.')
  }
  if (command === 'check-stripe') {
    const words = { ok: 'ok', problem: 'PROBLEM', notChecked: 'not checked' }
    for await (const { name, result, text } of services.stripeCheck.run()) {
      console.log(`${words[result].padEnd(11)}  ${name}: ${text}`)
      if (result === 'problem') process.exitCode = 1
    }
  }
  if (command === 'delete-test-orders') {
    const report = await services.testOrders.delete(argument === '--yes')
    console.log(describe(report).join('\n'))
    if (report.isInterrupted) process.exitCode = 1
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  services.mails.close()
  cache.close()
  await database.close()
}
