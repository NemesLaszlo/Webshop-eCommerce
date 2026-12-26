import { createTransport, type Transporter } from 'nodemailer'
import SMTPConnection from 'nodemailer/lib/smtp-connection'
import type { MailSettings } from '../settings/mail.ts'

/** A slow server that is still working on an email must not lose the connection, or the email is sent a second time. */
const MIN_SOCKET_TIMEOUT = 60_000

const toConnection = ({ host, port, security, timeout }: MailSettings) => ({
  host,
  port,
  // Always said, because port 465 would switch it on otherwise.
  secure: security === 'tls',
  // Without it, an email would go out in the clear when somebody on the way hides that the server can encrypt.
  requireTLS: security === 'starttls',
  ignoreTLS: security === 'none',
  connectionTimeout: timeout,
  greetingTimeout: timeout,
  dnsTimeout: timeout,
  socketTimeout: Math.max(timeout, MIN_SOCKET_TIMEOUT),
})

/** Nothing connects before the first email. */
export function openMailServer(settings: MailSettings): Transporter {
  const { auth, from } = settings
  return createTransport({ ...toConnection(settings), ...(auth && { auth: { user: auth.user, pass: auth.password } }) }, { from })
}

/**
 * Whether the mail server asks for a user and a password. When it does not, nodemailer sends without them and says nothing.
 * Null when the server does not answer.
 */
export async function offersSignIn(settings: MailSettings): Promise<boolean | null> {
  const connection = new SMTPConnection(toConnection(settings))
  try {
    return await new Promise((resolve) => {
      for (const event of ['error', 'end']) connection.on(event, () => resolve(null))
      connection.connect((error) => resolve(error ? null : connection.allowsAuth))
    })
  } finally {
    connection.close()
  }
}
