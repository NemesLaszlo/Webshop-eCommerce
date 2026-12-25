import type {
  ChangePasswordDTO, DeleteAccountDTO, LoginDTO, ProfileDTO, RegisterDTO, RequestPasswordResetDTO, ResetPasswordDTO, UpdateProfileDTO,
} from '@webshop/contracts'
import { ObjectId } from 'mongodb'
import { isDuplicateKey, type Database } from '../database/database.ts'
import type { UserDocument } from '../database/documents.ts'
import { Errors } from '../errors.ts'
import type { MailService } from '../mail/mail.service.ts'
import type { MailTemplates } from '../mail/templates.ts'
import type { PaymentService } from '../orders/payment.service.ts'
import type { RateLimiter } from '../shop/rateLimiter.ts'
import { hashPassword, verifyForUnknownUser, verifyPassword } from './password.ts'
import type { SessionService, SignedInUser } from './session.service.ts'
import { createToken, hashToken } from './token.ts'
import { toProfileDTO } from './user.mapper.ts'
import type { UserService } from './user.service.ts'

const RESET_LINK_LIFETIME = 60 * 60_000

/** What people do with their own account. */
export class AccountService {
  private readonly database: Database
  private readonly sessions: SessionService
  private readonly users: UserService
  private readonly payments: PaymentService
  private readonly mails: MailService
  private readonly templates: MailTemplates
  private readonly limiter: RateLimiter

  constructor(services: {
    database: Database
    sessions: SessionService
    users: UserService
    payments: PaymentService
    mails: MailService
    templates: MailTemplates
    limiter: RateLimiter
  }) {
    this.database = services.database
    this.sessions = services.sessions
    this.users = services.users
    this.payments = services.payments
    this.mails = services.mails
    this.templates = services.templates
    this.limiter = services.limiter
  }

  async register(input: RegisterDTO, ip: string): Promise<UserDocument> {
    await this.limiter.check('register', ip)
    const user: UserDocument = {
      _id: new ObjectId(), name: input.name, email: input.email, passwordHash: await hashPassword(input.password), role: 'customer', isBlocked: false,
      lockCount: 0, createdAt: new Date(),
    }
    try {
      await this.database.users.insertOne(user)
    } catch (error) {
      throw isDuplicateKey(error) ? Errors.emailTaken() : error
    }
    return user
  }

  async login(input: LoginDTO, ip: string): Promise<UserDocument> {
    await this.limiter.check('loginAddress', ip)
    await this.limiter.check('login', ip, input.email)
    const user = await this.database.users.findOne({ email: input.email })
    const isRight = user ? await verifyPassword(input.password, user.passwordHash) : await verifyForUnknownUser(input.password)
    if (!user || !isRight) throw Errors.invalidCredentials()
    // Only somebody with the right password learns that the account is blocked.
    if (user.isBlocked) throw Errors.accountBlocked()
    return user
  }

  async updateProfile(caller: SignedInUser, input: UpdateProfileDTO): Promise<ProfileDTO> {
    const changesEmail = input.email !== caller.email
    if (changesEmail) await this.checkPassword(caller, input.password ?? '')
    try {
      return await this.database.transaction(async (session) => {
        // The address is only written when the password was checked. `caller` can be older than another change of the address.
        const user = await this.database.users.findOneAndUpdate(
          { _id: caller.id }, { $set: { name: input.name, ...(changesEmail && { email: input.email }) } }, { session, returnDocument: 'after' },
        )
        if (!user) throw Errors.notSignedIn()
        if (!changesEmail) return toProfileDTO(user)
        // A link that was sent to the old address must not open the account any more.
        await this.database.passwordResets.deleteMany({ userId: caller.id }, { session })
        await this.mails.queue(caller.email, this.templates.accountChanged(caller.name, `The email address is now ${input.email}.`), session)
        return toProfileDTO(user)
      })
    } catch (error) {
      throw isDuplicateKey(error) ? Errors.emailTaken() : error
    }
  }

  /** Signs out everywhere. The caller gets a new session from the controller. */
  async changePassword(caller: SignedInUser, input: ChangePasswordDTO): Promise<void> {
    await this.checkPassword(caller, input.currentPassword)
    await this.setPassword(caller.id, input.newPassword)
  }

  /** Never tells whether the address has an account. */
  async requestPasswordReset(input: RequestPasswordResetDTO, ip: string): Promise<void> {
    await this.limiter.check('passwordResetAddress', ip)
    await this.limiter.check('passwordReset', ip, input.email)
    const user = await this.database.users.findOne({ email: input.email, isBlocked: false })
    if (!user) return
    const token = createToken()
    await this.database.transaction(async (session) => {
      // Only the newest link works.
      await this.database.passwordResets.deleteMany({ userId: user._id }, { session })
      await this.database.passwordResets.insertOne(
        { _id: hashToken(token), userId: user._id, expiresAt: new Date(Date.now() + RESET_LINK_LIFETIME) }, { session },
      )
      await this.mails.queue(user.email, this.templates.passwordReset(user.name, token), session)
    })
  }

  async resetPassword(input: ResetPasswordDTO, ip: string): Promise<void> {
    await this.limiter.check('resetToken', ip)
    // Deleted in one step, so that a link works once even if it is sent twice at the same time.
    const reset = await this.database.passwordResets.findOneAndDelete({ _id: hashToken(input.token) })
    if (!reset || reset.expiresAt < new Date()) throw Errors.resetLinkInvalid()
    await this.setPassword(reset.userId, input.newPassword)
  }

  /** Removes the person. Orders stay with the name and the address, because the law asks shops to keep their books. */
  async delete(caller: SignedInUser, input: DeleteAccountDTO): Promise<void> {
    await this.checkPassword(caller, input.password)
    // Before an order is cancelled, and again below, because another admin can leave in between.
    await this.database.transaction((session) => this.users.keepAnAdmin(caller.id, session))
    await this.payments.closeUnpaidOrdersOf(caller.id, 'The account was deleted.')
    await this.database.transaction(async (session) => {
      await this.users.keepAnAdmin(caller.id, session)
      await this.sessions.signOutEverywhere(caller.id, session)
      await this.database.passwordResets.deleteMany({ userId: caller.id }, { session })
      await this.database.reviews.updateMany({ userId: caller.id }, { $set: { userId: null, author: 'Former customer' } }, { session })
      await this.database.users.deleteOne({ _id: caller.id }, { session })
    })
  }

  private async setPassword(userId: ObjectId, password: string): Promise<void> {
    const passwordHash = await hashPassword(password)
    await this.database.transaction(async (session) => {
      const user = await this.database.users.findOneAndUpdate({ _id: userId }, { $set: { passwordHash } }, { session })
      if (!user) throw Errors.resetLinkInvalid()
      await this.sessions.signOutEverywhere(userId, session)
      await this.database.passwordResets.deleteMany({ userId }, { session })
      await this.mails.queue(user.email, this.templates.accountChanged(user.name, 'The password is new.'), session)
    })
  }

  private async checkPassword(caller: SignedInUser, password: string): Promise<void> {
    await this.limiter.check('password', caller.id.toHexString())
    const user = await this.database.users.findOne({ _id: caller.id })
    if (!user || !(await verifyPassword(password, user.passwordHash))) throw Errors.wrongPassword()
  }
}
