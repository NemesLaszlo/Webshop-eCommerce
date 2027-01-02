import type { ObjectId } from 'mongodb'

/** A picture that arrives in parts. They wait in the storage, so each of them can reach another server. See `UploadService`. */
export interface UploadDocument {
  _id: ObjectId
  /** Of the whole file, in bytes. */
  size: number
  /** In bytes. Kept here, because the setting can be another one before the last part arrives. */
  partSize: number
  createdAt: Date
  /** The picture that was made of the parts. Null until then. */
  imageId: ObjectId | null
}
