import type { Config } from '../config.ts'
import type { Database } from '../database/database.ts'
import type { Logger } from '../log.ts'
import { verifyPassword } from './password.ts'
import type { SessionService } from './session.service.ts'

/** The accounts that `seed` makes. The README names the password, so everybody knows it. */
export const DEMO_PASSWORD = 'webshop-demo'
export const DEMO_PEOPLE = [
  { name: 'Demo Admin', email: 'admin@example.com', role: 'admin' },
  { name: 'Anna Kiss', email: 'anna@example.com', role: 'customer' },
] as const

/**
 * `seed` refuses a shop that is online, but a database that was filled on somebody's computer can go online later. Then everybody
 * could sign in as its admin. The password decides, and not the address: whoever has set one of their own keeps the account. All
 * admins are checked, because the demo admin may have another address by now. There are few of them, so this does not take long.
 */
export async function blockDemoAccounts({ database, config, sessions, log }: {
  database: Database
  config: Config
  sessions: SessionService
  log: Logger
}): Promise<void> {
  if (!config.isOnline) return
  const users = await database.users.find({ isBlocked: false, $or: [{ role: 'admin' }, { email: { $in: DEMO_PEOPLE.map(({ email }) => email) } }] }).toArray()
  let count = 0
  for (const { _id, passwordHash } of users) {
    if (!(await verifyPassword(DEMO_PASSWORD, passwordHash))) continue
    count += await database.transaction(async (session) => {
      const { modifiedCount } = await database.users.updateOne({ _id, passwordHash }, { $set: { isBlocked: true } }, { session })
      if (modifiedCount > 0) {
        await sessions.signOutEverywhere(_id, session)
        await database.emailLinks.deleteMany({ userId: _id }, { session })
      }
      return modifiedCount
    })
  }
  if (count === 0) return
  log.warn(
    { count },
    'Accounts with the password of the demo were blocked, because it is public and the shop is online. '
    + 'For an admin of your own, register in the shop and run: node backend/dist/cli.js admin <email>',
  )
}
