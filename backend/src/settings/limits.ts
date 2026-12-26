import { z } from 'zod'
import { optional, toMilliseconds } from './values.ts'

export interface Rule {
  /** How often, in one window. */
  limit: number
  /** In milliseconds. */
  window: number
}

interface Range {
  max: number
  minWindow: string
}
/** For what somebody could guess, and for emails to a mailbox. With more tries, or with new ones every minute, the limit would protect nobody. */
const TRIES: Range = { max: 100, minWindow: '15m' }
/** For what only costs work. */
const REQUESTS: Range = { max: 100_000, minWindow: '1m' }
const MAX_WINDOW = '24h'

/** "10/15m" is ten times in fifteen minutes. */
function toRule(text: string): Rule {
  const [, limit, window = ''] = /^(\d+)\/(\w+)$/.exec(text) ?? []
  return { limit: Number(limit), window: toMilliseconds(window) }
}

const rule = (standard: string, { max, minWindow }: Range) => optional(
  z.string().transform(toRule).refine(
    ({ limit, window }) => limit >= 1 && limit <= max && window >= toMilliseconds(minWindow) && window <= toMilliseconds(MAX_WINDOW),
    `Write how often and in what time, such as ${standard}. At most ${max} times, in ${minWindow} to ${MAX_WINDOW}.`,
  ).prefault(standard),
)

/** How often something may be tried. The names on the right are the rules of `RateLimiter`. */
export const limitSettings = z.object({
  /** One address and one account: slows down guessing a password. */
  LIMIT_LOGIN: rule('10/15m', TRIES),
  /** One address and all accounts: slows down trying leaked passwords. */
  LIMIT_LOGIN_ADDRESS: rule('100/15m', TRIES),
  /** One account and all addresses: slows down guessing with many computers. The owner gets back in with a new password. */
  LIMIT_LOGIN_ACCOUNT: rule('100/1h', TRIES),
  /** Somebody who is signed in, or has a link for a new address, and types the password again. */
  LIMIT_PASSWORD: rule('10/15m', TRIES),
  /** One address and all mailboxes: links for new customers and for changed addresses together. */
  LIMIT_EMAIL_LINK: rule('20/1h', TRIES),
  /** One mailbox and all addresses: nobody can flood it from many networks, whether it has an account or not. */
  LIMIT_EMAIL_LINK_MAILBOX: rule('3/1h', TRIES),
  /** One address that opens such links: slows down guessing one. */
  LIMIT_EMAIL_TOKEN: rule('20/1h', TRIES),
  /** One address and one account. */
  LIMIT_PASSWORD_RESET: rule('5/1h', TRIES),
  /** One address and all accounts: nobody can fill the mailboxes of all customers. */
  LIMIT_PASSWORD_RESET_ADDRESS: rule('20/1h', TRIES),
  /** One account and all addresses: nobody can flood the mailbox of a customer from many networks. */
  LIMIT_PASSWORD_RESET_ACCOUNT: rule('3/1h', TRIES),
  /** One address that opens such links: slows down guessing one. */
  LIMIT_RESET_TOKEN: rule('20/1h', TRIES),
  /** One address, or one customer who is signed in: slows down finding the order of somebody whose email address is known. */
  LIMIT_WITHDRAWAL: rule('10/15m', TRIES),
  /**
   * One mailbox in the form without a sign-in, and all addresses: the same with many networks. More than LIMIT_WITHDRAWAL, so one network alone
   * cannot use it up. A short time, because a stranger can keep the customer from the form. With an account, they can still withdraw there.
   */
  LIMIT_WITHDRAWAL_MAILBOX: rule('20/15m', TRIES),
  /** One customer. */
  LIMIT_ORDER: rule('30/1h', REQUESTS),
  /** Each of them can ask Stripe, which has a limit of its own for the whole shop. */
  LIMIT_PAYMENT: rule('60/1m', REQUESTS),
}).transform((values) => ({
  login: values.LIMIT_LOGIN,
  loginAddress: values.LIMIT_LOGIN_ADDRESS,
  loginAccount: values.LIMIT_LOGIN_ACCOUNT,
  password: values.LIMIT_PASSWORD,
  emailLink: values.LIMIT_EMAIL_LINK,
  emailLinkMailbox: values.LIMIT_EMAIL_LINK_MAILBOX,
  emailToken: values.LIMIT_EMAIL_TOKEN,
  passwordReset: values.LIMIT_PASSWORD_RESET,
  passwordResetAddress: values.LIMIT_PASSWORD_RESET_ADDRESS,
  passwordResetAccount: values.LIMIT_PASSWORD_RESET_ACCOUNT,
  resetToken: values.LIMIT_RESET_TOKEN,
  withdrawal: values.LIMIT_WITHDRAWAL,
  withdrawalMailbox: values.LIMIT_WITHDRAWAL_MAILBOX,
  order: values.LIMIT_ORDER,
  payment: values.LIMIT_PAYMENT,
}))
export type LimitSettings = z.output<typeof limitSettings>
