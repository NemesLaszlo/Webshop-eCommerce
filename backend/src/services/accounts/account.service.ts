import type {
  ChangePasswordDTO, ConfirmEmailDTO, ConfirmRegistrationDTO, DeleteAccountDTO, EmailLinkDTO, LoginDTO, ProfileDTO, ReadEmailLinkDTO, RegisterDTO,
  RequestPasswordResetDTO, ResetPasswordDTO, UpdateProfileDTO,
} from '@webshop/shared'
import { ObjectId } from 'mongodb'
import type { Database } from '../../database/database.ts'
import { Errors } from '../../errors.ts'
import type { UserDocument } from '../../models/accounts/user.document.ts'
import { toProfileDTO } from '../../models/accounts/user.mapper.ts'
import type { AccountSettings } from '../../settings/accounts.ts'
import type { RateLimiter } from '../limits/rateLimiter.ts'
import type { MailService } from '../mail/mail.service.ts'
import type { MailTemplates } from '../mail/templates.ts'
import type { PaymentService } from '../payments/payment.service.ts'
import type { EmailLinkService } from './emailLink.service.ts'
import { hashPassword, verifyForUnknownUser, verifyPassword } from './password.ts'
import type { SessionService, SignedInUser } from './session.service.ts'
import { createToken, hashToken } from './token.ts'
import type { UserService } from './user.service.ts'

/** What people do with their own account. */
export class AccountService {
  private readonly database: Database
  private readonly sessions: SessionService
  private readonly users: UserService
  private readonly emailLinks: EmailLinkService
  private readonly payments: PaymentService
  private readonly mails: MailService
  private readonly templates: MailTemplates
  private readonly limiter: RateLimiter
  private readonly settings: AccountSettings

  constructor(services: {
    database: Database
    sessions: SessionService
    users: UserService
    emailLinks: EmailLinkService
    payments: PaymentService
    mails: MailService
    templates: MailTemplates
    limiter: RateLimiter
    settings: AccountSettings
  }) {
    this.database = services.database
    this.sessions = services.sessions
    this.users = services.users
    this.emailLinks = services.emailLinks
    this.payments = services.payments
    this.mails = services.mails
    this.templates = services.templates
    this.limiter = services.limiter
    this.settings = services.settings
  }

  /** Sends an email to the address. Never tells whether it has an account. */
  async register(input: RegisterDTO, ip: string): Promise<void> {
    if (!(await this.emailLinks.maySend(input.email, ip))) return
    await this.database.transaction((session) => this.emailLinks.send(input.email, null, session))
  }

  async readEmailLink(input: ReadEmailLinkDTO, ip: string): Promise<EmailLinkDTO> {
    const { email, userId } = await this.emailLinks.open(input.token, ip)
    return { email, isNew: userId === null }
  }

  async confirmRegistration(input: ConfirmRegistrationDTO, ip: string): Promise<UserDocument> {
    const link = await this.emailLinks.open(input.token, ip)
    if (link.userId) throw Errors.emailLinkInvalid()
    const user: UserDocument = {
      _id: new ObjectId(), name: input.name, email: link.email, passwordHash: await hashPassword(input.password), role: 'customer', isBlocked: false,
      lockCount: 0, createdAt: new Date(),
    }
    await this.emailLinks.use(link, (session) => this.database.users.insertOne(user, { session }))
    return user
  }

  async login(input: LoginDTO, ip: string): Promise<UserDocument> {
    await this.limiter.check('loginAddress', ip)
    await this.limiter.check('login', ip, input.email)
    await this.limiter.check('loginAccount', input.email)
    const user = await this.database.users.findOne({ email: input.email })
    const isRight = user ? await verifyPassword(input.password, user.passwordHash) : await verifyForUnknownUser(input.password)
    if (!user || !isRight) throw Errors.invalidCredentials()
    // Only somebody with the right password learns that the account is blocked.
    if (user.isBlocked) throw Errors.accountBlocked()
    return user
  }

  /**
   * Saves the name. A new address only gets a link, and the answer still has the old one. Whether the new one has an account is not told.
   * `caller` can be older than another change of the address, so it only decides whether the password is needed.
   */
  async updateProfile(caller: SignedInUser, input: UpdateProfileDTO, ip: string): Promise<ProfileDTO> {
    let account: Pick<UserDocument, '_id'> & Partial<UserDocument> = { _id: caller.id }
    let maySend = false
    if (input.email !== caller.email) {
      if (!input.password) throw Errors.invalidInput({ password: ['Enter your password to change the email.'] })
      const { passwordHash } = await this.checkPassword(caller.id, input.password)
      maySend = await this.emailLinks.maySend(input.email, ip)
      // A new password or a block since then ends all changes that wait, so no new one may start.
      account = { _id: caller.id, passwordHash, isBlocked: false }
    }
    return this.database.transaction(async (session) => {
      // The count makes sure that something is written, also when the name is the same. So a reset at the same moment has to wait.
      const user = await this.database.users.findOneAndUpdate(
        account, { $set: { name: input.name }, $inc: { lockCount: 1 } }, { session, returnDocument: 'after' },
      )
      if (!user) throw Errors.notSignedIn()
      if (maySend && user.email !== input.email) {
        await this.emailLinks.send(input.email, user._id, session)
        // Now, because a new password still stops the change.
        await this.mails.queue(user.email, this.templates.emailChangeRequested(input.email), session)
      }
      return toProfileDTO(user)
    })
  }

  /** Works without a session, because the link may be opened on another device. The password shows that it is the right person. */
  async confirmEmail(input: ConfirmEmailDTO, ip: string): Promise<void> {
    const link = await this.emailLinks.open(input.token, ip)
    if (!link.userId) throw Errors.emailLinkInvalid()
    const { _id, passwordHash } = await this.checkPassword(link.userId, input.password)
    await this.emailLinks.use(link, async (session) => {
      const before = await this.database.users.findOneAndUpdate(
        { _id, passwordHash, isBlocked: false }, { $set: { email: link.email } }, { session, returnDocument: 'before' },
      )
      if (!before) throw Errors.emailLinkInvalid()
      // A link that was sent to the old address must not open the account any more.
      await this.database.passwordResets.deleteMany({ userId: _id }, { session })
      await this.mails.queue(before.email, this.templates.emailChanged(link.email), session)
    })
  }

  /** Signs out everywhere. The caller gets a new session from the controller. */
  async changePassword(caller: SignedInUser, input: ChangePasswordDTO, ip: string): Promise<UserDocument> {
    const { passwordHash } = await this.checkPassword(caller.id, input.currentPassword)
    // Only if the password that was checked is still the right one. A reset could have replaced it a moment ago.
    const user = await this.renewSignIn({ _id: caller.id, passwordHash }, await hashPassword(input.newPassword), ip)
    if (!user) throw Errors.wrongPassword()
    return user
  }

  /** Never tells whether the address has an account. */
  async requestPasswordReset(input: RequestPasswordResetDTO, ip: string): Promise<void> {
    await this.limiter.check('passwordResetAddress', ip)
    await this.limiter.check('passwordReset', ip, input.email)
    const user = await this.database.users.findOne({ email: input.email, isBlocked: false })
    if (!user) return
    // Silent, because an error would tell that the account exists. The link that was sent last stays valid.
    if (!(await this.limiter.allows('passwordResetAccount', user._id.toHexString()))) return
    const token = createToken()
    await this.database.transaction(async (session) => {
      // The account can have another address by now, or be blocked or gone. Then the old mailbox must not get a link. The write also makes a
      // new address or a deletion at the same moment wait, and that ends the link afterwards. Reading the account again would not do that.
      const { matchedCount } = await this.database.users.updateOne(
        { _id: user._id, email: user.email, isBlocked: false }, { $inc: { lockCount: 1 } }, { session },
      )
      if (matchedCount === 0) return
      // Only the newest link works.
      await this.database.passwordResets.deleteMany({ userId: user._id }, { session })
      await this.database.passwordResets.insertOne(
        { _id: hashToken(token), userId: user._id, expiresAt: new Date(Date.now() + this.settings.resetLinkLifetime) }, { session },
      )
      await this.mails.queue(user.email, this.templates.passwordReset(token), session)
    })
  }

  async resetPassword(input: ResetPasswordDTO, ip: string): Promise<void> {
    await this.limiter.check('resetToken', ip)
    const link = { _id: hashToken(input.token), expiresAt: { $gt: new Date() } }
    if (!(await this.database.passwordResets.countDocuments(link, { limit: 1 }))) throw Errors.resetLinkInvalid()
    // Before the link is used up: this is refused when too many are waiting, and then the link has to work again.
    const passwordHash = await hashPassword(input.newPassword)
    // Deleted in one step, so that a link works once even if it is sent twice at the same time.
    const reset = await this.database.passwordResets.findOneAndDelete(link)
    if (!reset) throw Errors.resetLinkInvalid()
    const user = await this.renewSignIn({ _id: reset.userId }, passwordHash, ip)
    if (!user) throw Errors.resetLinkInvalid()
  }

  /**
   * Removes the person. Orders stay with the name and the address, because the law asks shops to keep their books. After some years,
   * `OldOrderService` removes these too.
   */
  async delete(caller: SignedInUser, input: DeleteAccountDTO): Promise<void> {
    await this.checkPassword(caller.id, input.password)
    // Before an order is cancelled, and again below, because another admin can leave in between.
    await this.database.transaction((session) => this.users.keepAnAdmin(caller.id, session))
    await this.payments.closeUnpaidOrdersOf(caller.id, 'customer', { note: 'The account was deleted.' })
    await this.database.transaction(async (session) => {
      await this.users.keepAnAdmin(caller.id, session)
      await this.sessions.signOutEverywhere(caller.id, session)
      await this.database.passwordResets.deleteMany({ userId: caller.id }, { session })
      await this.database.reviews.updateMany({ userId: caller.id }, { $set: { userId: null, author: 'Former customer' } }, { session })
      const user = await this.database.users.findOneAndDelete({ _id: caller.id }, { session })
      if (!user) return
      await this.database.mails.deleteMany({ to: user.email }, { session })
      // What waits for this account, and what others asked for with its address. The address is personal data.
      await this.database.emailLinks.deleteMany({ $or: [{ userId: user._id }, { email: user.email }] }, { session })
    })
  }

  /** Sets the password, ends all sessions, reset links and a change of the address that waits, and tells the owner. Returns the account, or null when `which` fits none any more. */
  private async renewSignIn(which: Pick<UserDocument, '_id'> & Partial<UserDocument>, passwordHash: string, ip: string): Promise<UserDocument | null> {
    const renewed = await this.database.transaction(async (session) => {
      const user = await this.database.users.findOneAndUpdate(which, { $set: { passwordHash } }, { session, returnDocument: 'after' })
      if (!user) return null
      await this.sessions.signOutEverywhere(user._id, session)
      await this.database.passwordResets.deleteMany({ userId: user._id }, { session })
      await this.database.emailLinks.deleteMany({ userId: user._id }, { session })
      await this.mails.queue(user.email, this.templates.accountChanged('The password is new.'), session)
      return user
    })
    if (!renewed) return null
    // Neither somebody who tried to guess the old password nor their own tries with it keep the owner out.
    await this.limiter.clear('loginAccount', renewed.email)
    await this.limiter.clear('login', ip, renewed.email)
    return renewed
  }

  private async checkPassword(id: ObjectId, password: string): Promise<UserDocument> {
    await this.limiter.check('password', id.toHexString())
    const user = await this.database.users.findOne({ _id: id })
    if (!user || !(await verifyPassword(password, user.passwordHash))) throw Errors.wrongPassword()
    return user
  }
}
