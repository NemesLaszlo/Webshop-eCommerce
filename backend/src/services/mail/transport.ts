import { createTransport, type Transporter } from 'nodemailer'
import type { MailSettings } from '../../settings/mail.ts'

/** A slow server that is still working on an email must not lose the connection, or the email is sent a second time. */
const MIN_SOCKET_TIMEOUT = 60_000

/** Nothing connects before the first email. */
export function openMailServer({ host, port, security, auth, timeout, from }: MailSettings): Transporter {
  return createTransport({
    host,
    port,
    // Always said, because port 465 would switch it on otherwise.
    secure: security === 'tls',
    // Without it, an email would go out in the clear when somebody on the way hides that the server can encrypt.
    requireTLS: security === 'starttls',
    ignoreTLS: security === 'none',
    ...(auth && { auth: { user: auth.user, pass: auth.password } }),
    connectionTimeout: timeout,
    greetingTimeout: timeout,
    dnsTimeout: timeout,
    socketTimeout: Math.max(timeout, MIN_SOCKET_TIMEOUT),
  }, { from })
}
