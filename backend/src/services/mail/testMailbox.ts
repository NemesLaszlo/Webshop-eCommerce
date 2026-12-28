import type { Config } from '../../config.ts'
import type { Logger } from '../../log.ts'
import { isTestMailbox } from '../../settings/mail.ts'
import { isLive } from '../../settings/stripe.ts'

/**
 * Somebody who opens a shop and forgets the mail server would only notice when nobody can register. It is no reason to stop, because a
 * real mail server can run on the same computer.
 */
export function warnAboutTestMailbox({ mail, stripe, isOnline }: Pick<Config, 'mail' | 'stripe' | 'isOnline'>, log: Logger): void {
  if (!isTestMailbox(mail.host) || !(isOnline || isLive(stripe.secretKey) || mail.auth)) return
  log.warn(`Emails go to ${mail.host}. If that is the test mailbox, no customer gets one: write the name of your mail server in SMTP_HOST. `
    + 'If a real mail server runs there, all is well.')
}
