import type { ObjectId } from 'mongodb'

/** A link that proves who reads the emails of an address. See `EmailLinkService`. */
export interface EmailLinkDocument {
  /** The SHA-256 of the token in the link. */
  _id: string
  /** The address that the link was sent to, in small letters. */
  email: string
  /** The account that wants to have the address. Null for a new customer. */
  userId: ObjectId | null
  /** MongoDB deletes it up to some minutes later, so every query has to look at the time too. */
  expiresAt: Date
}
