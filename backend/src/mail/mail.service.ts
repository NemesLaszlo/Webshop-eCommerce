import { ObjectId, type ClientSession } from 'mongodb'
import { createTransport, type Transporter } from 'nodemailer'
import type { Config } from '../config.ts'
import type { Database } from '../database/database.ts'
import type { Logger } from '../log.ts'
import type { MailContent } from './templates.ts'

const MAX_ATTEMPTS = 10
const BATCH = 50

/**
 * Emails are first written to the database, in the same transaction as what they tell about, and sent by a job. So a mail server
 * that is down never stops an order, and no email is sent for something that was rolled back. If the server dies between sending and
 * deleting, an email can go out twice, but it is never lost.
 */
export class MailService {
  private readonly database: Database
  private readonly config: Config
  private readonly log: Logger
  private readonly transport: Transporter

  constructor(database: Database, config: Config, log: Logger) {
    this.database = database
    this.config = config
    this.log = log
    this.transport = createTransport(config.mail.smtpUrl, { from: config.mail.from })
  }

  async queue(to: string, content: MailContent, session?: ClientSession): Promise<void> {
    const mail = { _id: new ObjectId(), to, ...content, attempts: 0, nextAttemptAt: new Date() }
    await this.database.mails.insertOne(mail, session ? { session } : {})
  }

  /** Sends what is due. A failed email waits longer each time: 1, 2, 4 minutes and so on. */
  async sendQueued(): Promise<void> {
    const due = await this.database.mails
      .find({ nextAttemptAt: { $lte: new Date() }, attempts: { $lt: MAX_ATTEMPTS } }).sort({ nextAttemptAt: 1 }).limit(BATCH).toArray()
    for (const mail of due) {
      try {
        await this.transport.sendMail({ from: this.config.mail.from, to: mail.to, subject: mail.subject, text: mail.text })
        await this.database.mails.deleteOne({ _id: mail._id })
      } catch (error) {
        const attempts = mail.attempts + 1
        await this.database.mails.updateOne(
          { _id: mail._id }, { $set: { attempts, nextAttemptAt: new Date(Date.now() + 2 ** (attempts - 1) * 60_000) } },
        )
        // Not the error itself: its message and the answer of the mail server hold the address of the recipient.
        const { code, responseCode, command } = error as { code?: unknown; responseCode?: unknown; command?: unknown }
        const details = { mailId: mail._id, attempts, code, responseCode, command }
        if (attempts < MAX_ATTEMPTS) this.log.warn(details, 'An email could not be sent and is tried again')
        else this.log.error(details, 'An email could not be sent and is given up')
      }
    }
  }

  close(): void {
    this.transport.close()
  }
}
