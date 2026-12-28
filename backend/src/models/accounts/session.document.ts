import type { ObjectId } from 'mongodb'

export interface SessionDocument {
  /** The SHA-256 of the token in the cookie. Somebody who reads the database cannot sign in with it. */
  _id: string
  userId: ObjectId
  expiresAt: Date
}
