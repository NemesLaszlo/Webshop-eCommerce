import { isIPv6 } from 'node:net'
import parseAddresses from 'nodemailer/lib/addressparser'
import { z } from 'zod'
import { lifetime, onceRight, optional, wholeNumber } from './values.ts'

/**
 * `starttls` begins without encryption and switches it on before anything else, or sends nothing. `tls` is encrypted from the first
 * byte. `none` is never encrypted.
 */
type Security = 'starttls' | 'tls' | 'none'

export interface MailSettings {
  host: string
  port: number
  security: Security
  /** Null when the mail server wants no sign-in. */
  auth: { user: string; password: string } | null
  /** How long the mail server may take to answer, in milliseconds. */
  timeout: number
  /** The sender of all emails, as an address or as a name with an address. */
  from: string
}

const TEST_MAILBOX_PORT = 1025
/** The ports that mail servers use. */
const PORTS: Record<Security, number> = { starttls: 587, tls: 465, none: 25 }

/** On this computer or in the Compose file. Such a mailbox catches every email, and nobody gets one. */
export const isTestMailbox = (host: string): boolean => ['localhost', '127.0.0.1', '::1', 'mailbox'].includes(host)

const isHost = (text: string): boolean => isIPv6(text) || /^[^\s:/@]+$/.test(text)

/** Read by the same parser that later writes the header of the email. */
function isSender(text: string): boolean {
  const [sender, ...more] = parseAddresses(text)
  const address = sender && 'address' in sender ? sender.address : undefined
  return address !== undefined && more.length === 0 && z.regexes.unicodeEmail.test(address) && !/\p{Cc}/u.test(text)
}

export const mailSettings = z.object({
  /** It held everything in one address. Ignored, all emails would go to the test mailbox without a word. */
  SMTP_URL: optional(z.undefined(
    'It is not used any more. Write SMTP_HOST, SMTP_PORT, SMTP_SECURITY, SMTP_USER and SMTP_PASSWORD instead, and delete this one. See "Email" in .env.example.',
  )),
  SMTP_HOST: optional(
    z.string().toLowerCase().refine(isHost, 'Write only the name of the mail server, such as mail.example.com. The port has a setting of its own, SMTP_PORT.')
      .default('localhost'),
  ),
  SMTP_PORT: optional(wholeNumber(1, 65_535).optional()),
  SMTP_SECURITY: optional(z.enum(['starttls', 'tls', 'none'], 'Write starttls, tls or none.').optional()),
  SMTP_USER: optional(z.string().optional()),
  SMTP_PASSWORD: optional(z.string().optional()),
  SMTP_TIMEOUT: optional(lifetime('5s', '5m').prefault('30s')),
  MAIL_FROM: optional(
    z.string().refine(isSender, 'Write one address, or a name with an address, such as My shop <shop@example.com>.')
      .default('Webshop <shop@example.com>'),
  ),
}).superRefine(({ SMTP_USER, SMTP_PASSWORD }, context) => {
  if ((SMTP_USER === undefined) === (SMTP_PASSWORD === undefined)) return
  const [given, missing] = SMTP_USER === undefined ? ['SMTP_PASSWORD', 'SMTP_USER'] : ['SMTP_USER', 'SMTP_PASSWORD']
  context.addIssue({ code: 'custom', path: [missing], message: `It is missing, but ${given} is set. Write both, or none of the two.` })
}, { when: onceRight('SMTP_USER', 'SMTP_PASSWORD') }).refine(
  ({ SMTP_HOST, SMTP_SECURITY, SMTP_USER, SMTP_PASSWORD }) =>
    SMTP_SECURITY !== 'none' || isTestMailbox(SMTP_HOST) || (SMTP_USER === undefined && SMTP_PASSWORD === undefined),
  {
    path: ['SMTP_SECURITY'], message: 'With none, everybody on the way can read the password. Write starttls or tls.',
    when: onceRight('SMTP_HOST', 'SMTP_SECURITY'),
  },
).transform((values): MailSettings => {
  const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASSWORD: password } = values
  const isTest = isTestMailbox(host)
  const security = values.SMTP_SECURITY ?? (values.SMTP_PORT === PORTS.tls ? 'tls' : isTest ? 'none' : 'starttls')
  return {
    host,
    port: values.SMTP_PORT ?? (isTest ? TEST_MAILBOX_PORT : PORTS[security]),
    security,
    auth: user !== undefined && password !== undefined ? { user, password } : null,
    timeout: values.SMTP_TIMEOUT,
    from: values.MAIL_FROM,
  }
})
