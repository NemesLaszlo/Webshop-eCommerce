import type { UserRole } from '@webshop/shared'
import type { CookieOptions, Request, RequestHandler, Response } from 'express'
import type { ClientSession, ObjectId } from 'mongodb'
import type { Database } from '../../database/database.ts'
import { Errors } from '../../errors.ts'
import type { UserDocument } from '../../models/accounts/user.document.ts'
import type { AccountSettings } from '../../settings/accounts.ts'
import { createToken, hashToken } from './token.ts'

export interface SignedInUser {
  id: ObjectId
  name: string
  email: string
  role: UserRole
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express is extended this way.
  namespace Express {
    interface Request {
      user?: SignedInUser
    }
  }
}

const DAY = 24 * 60 * 60_000

/**
 * Sessions are stored on the server and not in a signed token. So signing out, a new password and blocking an account work at once,
 * on every device.
 */
export class SessionService {
  readonly cookieName: string
  private readonly database: Database
  private readonly cookie: CookieOptions
  /** After the last visit, in milliseconds. */
  private readonly lifetime: number

  constructor(database: Database, publicUrl: URL, { sessionLifetime }: AccountSettings) {
    this.database = database
    this.lifetime = sessionLifetime
    const secure = publicUrl.protocol === 'https:'
    // With this prefix, browsers refuse the cookie from any other host, subdomains included.
    this.cookieName = secure ? '__Host-session' : 'session'
    this.cookie = { httpOnly: true, secure, sameSite: 'lax', path: '/' }
  }

  /** Reads the session cookie and sets `req.user`. Without a valid one, the caller is a visitor. */
  readonly middleware: RequestHandler = async (req, res, next) => {
    const token = this.readToken(req)
    if (!token) return next()
    const now = new Date()
    const session = await this.database.sessions.findOne({ _id: hashToken(token), expiresAt: { $gt: now } })
    const user = session && (await this.database.users.findOne({ _id: session.userId, isBlocked: false }))
    if (!user) {
      res.clearCookie(this.cookieName, this.cookie)
      return next()
    }
    req.user = { id: user._id, name: user.name, email: user.email, role: user.role }
    if (this.needsNewEnd(session.expiresAt.getTime() - now.getTime())) {
      const expiresAt = new Date(now.getTime() + this.lifetime)
      await this.database.sessions.updateOne({ _id: session._id }, { $set: { expiresAt } })
      res.cookie(this.cookieName, token, { ...this.cookie, expires: expiresAt })
    }
    next()
  }

  /**
   * Always a new token, so one that was planted before the sign-in is worth nothing. `user` is the account as it was when its password
   * was checked. If the password was changed or the account blocked since then, all sessions have ended and no new one may start.
   */
  async signIn(user: UserDocument, req: Request, res: Response): Promise<void> {
    await this.deleteCurrent(req)
    const token = createToken()
    const expiresAt = new Date(Date.now() + this.lifetime)
    await this.database.transaction(async (session) => {
      // The write makes it wait for a change of the password that has begun, like `UserService.lock`.
      const { matchedCount } = await this.database.users.updateOne(
        { _id: user._id, passwordHash: user.passwordHash, isBlocked: false }, { $inc: { lockCount: 1 } }, { session },
      )
      if (matchedCount === 0) throw Errors.invalidCredentials()
      await this.database.sessions.insertOne({ _id: hashToken(token), userId: user._id, expiresAt }, { session })
    })
    res.cookie(this.cookieName, token, { ...this.cookie, expires: expiresAt })
  }

  async signOut(req: Request, res: Response): Promise<void> {
    await this.deleteCurrent(req)
    res.clearCookie(this.cookieName, this.cookie)
  }

  async signOutEverywhere(userId: ObjectId, session?: ClientSession): Promise<void> {
    await this.database.sessions.deleteMany({ userId }, session ? { session } : {})
  }

  /**
   * Somebody who keeps coming back stays signed in. Once a day is enough to write that down, or more often when the lifetime is short.
   * A session can also have too much time left, from before the setting was lowered. Then it is shortened.
   */
  private needsNewEnd(timeLeft: number): boolean {
    return timeLeft < this.lifetime - Math.min(DAY, this.lifetime / 10) || timeLeft > this.lifetime
  }

  private async deleteCurrent(req: Request): Promise<void> {
    const token = this.readToken(req)
    if (token) await this.database.sessions.deleteOne({ _id: hashToken(token) })
  }

  private readToken(req: Request): string | undefined {
    const prefix = `${this.cookieName}=`
    return req.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix))?.slice(prefix.length)
  }
}
