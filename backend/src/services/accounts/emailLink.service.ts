import type { ClientSession, ObjectId } from 'mongodb'
import { isDuplicateKey, type Database } from '../../database/database.ts'
import { Errors } from '../../errors.ts'
import type { EmailLinkDocument } from '../../models/accounts/emailLink.document.ts'
import type { AccountSettings } from '../../settings/accounts.ts'
import type { RateLimiter } from '../limits/rateLimiter.ts'
import type { MailService } from '../mail/mail.service.ts'
import type { MailTemplates } from '../mail/templates.ts'
import { createToken, hashToken } from './token.ts'

/**
 * The links that prove that somebody reads the emails of an address: that of a new customer, or a new one for an account. Nothing here
 * tells whoever asks for a link whether the address has an account. Only its mailbox does.
 */
export class EmailLinkService {
  private readonly database: Database
  private readonly mails: MailService
  private readonly templates: MailTemplates
  private readonly limiter: RateLimiter
  private readonly settings: AccountSettings

  constructor(services: { database: Database; mails: MailService; templates: MailTemplates; limiter: RateLimiter; settings: AccountSettings }) {
    this.database = services.database
    this.mails = services.mails
    this.templates = services.templates
    this.limiter = services.limiter
    this.settings = services.settings
  }

  /** Counts a try before anybody looks for an account. False when the mailbox got enough; the caller must not show that. */
  async maySend(email: string, ip: string): Promise<boolean> {
    await this.limiter.check('emailLink', ip)
    return this.limiter.allows('emailLinkMailbox', email)
  }

  /** Writes to the address: a link when it is free, a hint when it has an account, and nothing when that is blocked. */
  async send(email: string, userId: ObjectId | null, session: ClientSession): Promise<void> {
    const owner = await this.database.users.findOne({ email }, { session })
    const token = createToken()
    // An account only waits for its newest address. New customers keep all links: they are in one mailbox, and a stranger must not end them.
    if (userId) await this.database.emailLinks.deleteMany({ userId }, { session })
    // Also when the address is taken, although nobody gets this token. So the work is the same, and the link to an address that was asked
    // for before ends in both cases. If it went on working, it would tell its owner that the new address has an account.
    const expiresAt = new Date(Date.now() + this.settings.emailLinkLifetime)
    await this.database.emailLinks.insertOne({ _id: hashToken(token), email, userId, expiresAt }, { session })
    if (!owner) await this.mails.queue(email, userId ? this.templates.confirmNewEmail(token) : this.templates.confirmRegistration(token), session)
    else if (!owner.isBlocked) await this.mails.queue(email, this.templates.alreadyRegistered(), session)
  }

  /** Finds a link that can still be used, and leaves it as it is. */
  async open(token: string, ip: string): Promise<EmailLinkDocument> {
    await this.limiter.check('emailToken', ip)
    const { users, emailLinks } = this.database
    const link = await emailLinks.findOne({ _id: hashToken(token), expiresAt: { $gt: new Date() } })
    if (!link || (await users.countDocuments({ email: link.email }, { limit: 1 }))) throw Errors.emailLinkInvalid()
    if (link.userId && !(await users.countDocuments({ _id: link.userId, isBlocked: false }, { limit: 1 }))) throw Errors.emailLinkInvalid()
    return link
  }

  /**
   * Uses a link up, together with `work`, which gives the address to an account. When that fails, the link stays. All other links to
   * the address end too. When two are used at the same moment, only one gets the address.
   */
  async use(link: EmailLinkDocument, work: (session: ClientSession) => Promise<unknown>): Promise<void> {
    const { emailLinks } = this.database
    try {
      await this.database.transaction(async (session) => {
        const { deletedCount } = await emailLinks.deleteOne({ _id: link._id, expiresAt: { $gt: new Date() } }, { session })
        if (deletedCount === 0) throw Errors.emailLinkInvalid()
        await emailLinks.deleteMany({ email: link.email }, { session })
        await work(session)
      })
    } catch (error) {
      // The address got an account after `open`.
      throw isDuplicateKey(error) ? Errors.emailLinkInvalid() : error
    }
  }
}
