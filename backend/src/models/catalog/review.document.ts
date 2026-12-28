import type { ObjectId } from 'mongodb'

export interface ReviewDocument {
  _id: ObjectId
  productId: ObjectId
  /** Null after the account was deleted. */
  userId: ObjectId | null
  author: string
  rating: number
  comment: string
  updatedAt: Date
}
