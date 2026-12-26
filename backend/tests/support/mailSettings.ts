/** The mail settings that have to mean the same with `node --env-file` and in Docker Compose. Only the test mailbox has another name there. */
export const MAIL_TABLE = [
  { env: {}, expected: { host: 'localhost', port: 1025, security: 'none', auth: null } },
  { env: { SMTP_HOST: 'mail.example.com' }, expected: { host: 'mail.example.com', port: 587, security: 'starttls' } },
  { env: { SMTP_HOST: 'mail.example.com', SMTP_PORT: '465' }, expected: { host: 'mail.example.com', port: 465, security: 'tls' } },
  { env: { SMTP_HOST: 'mail.example.com', SMTP_PORT: '2525' }, expected: { host: 'mail.example.com', port: 2525, security: 'starttls' } },
]

/** Passwords, and how `.env` has to hold them. */
export const PASSWORDS = [
  { password: 'a@b:c/d?e#f%41 g', line: "SMTP_PASSWORD='a@b:c/d?e#f%41 g'" },
  { password: '$HOME ${X} $$ $1', line: "SMTP_PASSWORD='$HOME ${X} $$ $1'" },
  { password: '\\n "quoted" \\\\ x', line: `SMTP_PASSWORD='\\n "quoted" \\\\ x'` },
  { password: "it's #1 @ 100%", line: `SMTP_PASSWORD="it's #1 @ 100%"` },
]
