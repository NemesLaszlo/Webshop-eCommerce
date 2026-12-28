import type { ObjectId } from 'mongodb'

/** A picture whose files are in the storage. See `ImageService`. */
export interface ImageDocument {
  _id: ObjectId
  /** When it was uploaded, or when a product was last saved that showed it before or after. */
  usedAt: Date
  /** From then on no product can use it, because its files disappear. */
  isDeleting: boolean
}
