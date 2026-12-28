import type { ObjectId } from 'mongodb'

export interface PasswordResetDocument {
  /** The SHA-256 of the token in the link. */
  _id: string
  userId: ObjectId
  expiresAt: Date
}
