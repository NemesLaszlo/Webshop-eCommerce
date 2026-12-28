import type { ObjectId } from 'mongodb'

/** An email that waits. It is deleted when the mail server has taken it, or a month after the last try. */
export interface MailDocument {
  _id: ObjectId
  to: string
  subject: string
  text: string
  attempts: number
  nextAttemptAt: Date
}
