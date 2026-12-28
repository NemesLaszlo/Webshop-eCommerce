import type { MailSettings } from '../../settings/mail.ts'
import { openMailServer } from './transport.ts'

/** What nodemailer adds to an error. Its message and its `response` are left out: servers repeat addresses in them, and some the sign-in. */
interface MailError {
  code?: unknown
  /** What Node.js called it, before nodemailer gave it a code of its own. */
  originalCode?: unknown
  /** The number that the mail server answered. */
  responseCode?: number
  /** What the shop had asked for. */
  command?: unknown
}

const SIGN_IN_NEEDED = 530

/** Sends one email right away, to try out the settings. Returns null when the mail server took it, or else what is wrong and where to look. */
export async function sendTestEmail(settings: MailSettings, shopName: string, to: string): Promise<string | null> {
  const mailServer = openMailServer(settings)
  try {
    await mailServer.sendMail({
      to, subject: `Test email – ${shopName}`, text: `This is a test. The mail settings of ${shopName} work.`,
    })
    return null
  } catch (error) {
    return explain(error, settings)
  } finally {
    mailServer.close()
  }
}

function explain(error: unknown, { host, port, security, timeout }: MailSettings): string {
  const { code, originalCode, responseCode, command } = error as MailError
  const server = `${host}, port ${port}`
  const answer = responseCode ? ` It answered ${responseCode}.` : ''
  if (isAboutCertificate(error)) {
    return `The certificate of ${host} is not valid for this name, is too old, or comes from an authority that Node.js does not know. `
      + 'SMTP_HOST has to be the name in the certificate. For an authority of your own, set NODE_EXTRA_CA_CERTS.'
  }
  switch (code) {
    case 'EDNS':
      return `No address was found for ${host}. Check SMTP_HOST.`
    case 'ETIMEDOUT':
      return `${server}, did not answer within ${timeout / 1000} seconds. Check SMTP_HOST and SMTP_PORT, and whether a firewall is in between.`
        + (security === 'tls' ? '' : ' If the port expects TLS from the start, as 465 does, write SMTP_SECURITY=tls.')
    case 'ESOCKET':
    case 'ETLS':
      if (originalCode === 'ECONNREFUSED') return `Nothing answers at ${server}. Check SMTP_HOST and SMTP_PORT.`
      return security === 'starttls'
        ? `${server}, did not switch on TLS.${answer} Try SMTP_SECURITY=tls with port 465, or ask your provider for the port with STARTTLS.`
        : `The connection to ${server}, failed. Check SMTP_PORT and SMTP_SECURITY: tls is for port 465, starttls for port 587.`
    case 'EAUTH':
      return `${host} refused the sign-in.${answer} Check SMTP_USER and SMTP_PASSWORD. Some providers want a password that is only for programs.`
    case 'EENVELOPE':
      if (responseCode === SIGN_IN_NEEDED) return `${host} wants a sign-in first.${answer} Set SMTP_USER and SMTP_PASSWORD, or check SMTP_SECURITY.`
      return command === 'MAIL FROM'
        ? `${host} refused the sender.${answer} MAIL_FROM has to be an address that this account may send from.`
        : `${host} refused the recipient.${answer} Try another address. If it refuses all of them, it may want a sign-in, or another sender in MAIL_FROM.`
    case 'EMESSAGE':
      return `${host} refused the email after reading it.${answer} Often the reason is the sender in MAIL_FROM.`
    default:
      return `${server}, ended the connection.${answer} Check SMTP_PORT and SMTP_SECURITY.`
  }
}

/** The message is only looked at. After STARTTLS it is all that nodemailer keeps of the reason. */
function isAboutCertificate(error: unknown): boolean {
  const { originalCode, message } = error as MailError & { message?: unknown }
  return /CERT|ALTNAME/i.test(String(originalCode)) || /certificate|altname/i.test(String(message))
}
