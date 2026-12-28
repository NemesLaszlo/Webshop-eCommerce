import type { UserRole } from '@webshop/shared'
import type { ObjectId } from 'mongodb'

export interface UserDocument {
  _id: ObjectId
  name: string
  /** In small letters. Its owner opened a link that was sent there. Accounts of the demo and those from before the links count as confirmed. */
  email: string
  passwordHash: string
  role: UserRole
  isBlocked: boolean
  /** Grows with every order, review, sign-in, change of the profile and link for a new password of this person. See `UserService.lock`. */
  lockCount: number
  createdAt: Date
}
