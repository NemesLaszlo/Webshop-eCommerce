import type { AdminUserDTO, PageDTO, QueryUsersDTO, UpdateUserDTO } from '@webshop/shared'
import type { ClientSession, Filter, ObjectId } from 'mongodb'
import type { Database } from '../../database/database.ts'
import { findPage } from '../../database/findPage.ts'
import { containsText } from '../../database/search.ts'
import { Errors } from '../../errors.ts'
import type { UserDocument } from '../../models/accounts/user.document.ts'
import { toAdminUserDTO } from '../../models/accounts/user.mapper.ts'
import type { SessionService } from './session.service.ts'

/** What admins do with accounts. */
export class UserService {
  private readonly database: Database
  private readonly sessions: SessionService

  constructor(database: Database, sessions: SessionService) {
    this.database = database
    this.sessions = sessions
  }

  query(input: QueryUsersDTO): Promise<PageDTO<AdminUserDTO>> {
    const filter: Filter<UserDocument> = input.search ? { $or: [{ name: containsText(input.search) }, { email: containsText(input.search) }] } : {}
    return findPage(this.database.users, filter, { createdAt: -1, _id: -1 }, input, toAdminUserDTO)
  }

  async update(id: ObjectId, { role, isBlocked }: UpdateUserDTO): Promise<AdminUserDTO> {
    return this.database.transaction(async (session) => {
      if (role === 'customer' || isBlocked) await this.keepAnAdmin(id, session)
      const user = await this.database.users.findOneAndUpdate(
        { _id: id }, { $set: { ...(role && { role }), ...(isBlocked !== undefined && { isBlocked }) } }, { session, returnDocument: 'after' },
      )
      if (!user) throw Errors.notFound()
      if (user.isBlocked) {
        await this.sessions.signOutEverywhere(id, session)
        // A new address that waits would otherwise be there again when the account is no longer blocked.
        await this.database.emailLinks.deleteMany({ userId: id }, { session })
      }
      return toAdminUserDTO(user)
    })
  }

  /**
   * Makes transactions of the same person wait for each other, and throws when the account is gone. Without it, two that start at the
   * same moment would both see what was there before, and one could write for an account that is being deleted.
   */
  async lock(id: ObjectId, session: ClientSession): Promise<void> {
    const { matchedCount } = await this.database.users.updateOne({ _id: id }, { $inc: { lockCount: 1 } }, { session })
    if (matchedCount === 0) throw Errors.notSignedIn()
  }

  /** Throws when `without` is the last admin who can sign in. */
  async keepAnAdmin(without: ObjectId, session: ClientSession): Promise<void> {
    // Two admins who remove each other at the same moment would both see the other one.
    await this.database.lock('admins', session)
    const others = await this.database.users.countDocuments({ _id: { $ne: without }, role: 'admin', isBlocked: false }, { limit: 1, session })
    if (others > 0) return
    const isAdmin = await this.database.users.countDocuments({ _id: without, role: 'admin', isBlocked: false }, { limit: 1, session })
    if (isAdmin > 0) throw Errors.lastAdmin()
  }
}
