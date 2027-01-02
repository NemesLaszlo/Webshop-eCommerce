import type { ImageDTO, UploadDTO } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import type { Database } from '../../database/database.ts'
import { Errors } from '../../errors.ts'
import type { UploadDocument } from '../../models/catalog/upload.document.ts'
import type { PictureSettings } from '../../settings/pictures.ts'
import type { FileStore } from '../storage/fileStore.ts'
import { deleteEach } from './deleteEach.ts'
import type { ImageService } from './image.service.ts'

const HOUR = 60 * 60_000
/** From the start of an upload until it is finished. A picture that nothing uses stays at least as long, so the one of an upload that still works is there. */
const LIFETIME = 24 * HOUR
/** Later than `LIFETIME`, so that no part is still on its way to the storage when the parts are deleted. */
const DELETED_AFTER = 25 * HOUR

/** In the folder of the pictures, because a right at the storage can be for that one alone. */
const toPartName = (id: ObjectId, index: number): string => `images/uploads/${id.toHexString()}-${index}`

const partCountOf = ({ size, partSize }: UploadDocument): number => Math.ceil(size / partSize)

/** Zero or less for a part that the upload does not have. */
const lengthOf = ({ size, partSize }: UploadDocument, index: number): number => Math.min(partSize, size - index * partSize)

/**
 * Takes pictures in parts that are small enough for the usual limits of proxies. The parts are files in the storage, and nothing is kept in
 * this process: every request of an upload can reach another server, and can be sent again when its answer was lost.
 */
export class UploadService {
  private readonly database: Database
  private readonly files: FileStore
  private readonly images: ImageService
  private readonly settings: PictureSettings

  constructor({ database, files, images, settings }: { database: Database; files: FileStore; images: ImageService; settings: PictureSettings }) {
    this.database = database
    this.files = files
    this.images = images
    this.settings = settings
  }

  async start(size: number): Promise<UploadDTO> {
    const { maxMb, partSize } = this.settings
    if (size > maxMb * 1024 * 1024) throw Errors.imageTooLarge()
    const upload: UploadDocument = { _id: new ObjectId(), size, partSize, createdAt: new Date(), imageId: null }
    await this.database.uploads.insertOne(upload)
    return { id: upload._id.toHexString(), partSize, partCount: partCountOf(upload) }
  }

  /** The same part again takes the place of the one before. */
  async savePart(id: ObjectId, index: number, content: Buffer): Promise<void> {
    const upload = await this.get(id)
    // So the parts together are never more than the size that was allowed at the start.
    if (content.length === 0 || content.length !== lengthOf(upload, index)) throw Errors.uploadPartInvalid()
    await this.files.save(toPartName(id, index), content)
  }

  /** Makes the picture of the parts. Called again, it returns the same one. */
  async finish(id: ObjectId): Promise<ImageDTO> {
    const upload = await this.get(id)
    if (upload.imageId) return { id: upload.imageId.toHexString() }
    const content = await this.readParts(upload)
    if (!content) {
      // Somebody who finished it at the same moment has deleted them.
      const { imageId } = await this.get(id)
      if (!imageId) throw Errors.uploadIncomplete()
      return { id: imageId.toHexString() }
    }
    const image = await this.images.add(content)
    const { matchedCount } = await this.database.uploads.updateOne({ _id: id, imageId: null }, { $set: { imageId: new ObjectId(image.id) } })
    // The other one was faster. Nothing uses the picture that was made here, so `ImageService.deleteUnused` removes it.
    if (matchedCount === 0) return this.finish(id)
    // The picture is there, so an error here is none for the caller: `deleteOld` comes back for what is left.
    await this.deleteParts(upload).catch(() => {})
    return image
  }

  /** Deletes the uploads that nobody can go on with, finished or not. Throws at the end when some are left. */
  async deleteOld(): Promise<void> {
    const old = this.database.uploads.find({ createdAt: { $lt: new Date(Date.now() - DELETED_AFTER) } })
    await deleteEach('Uploads', old, async (upload) => {
      await this.deleteParts(upload)
      // Last, so that there is never a part that no document knows.
      await this.database.uploads.deleteOne({ _id: upload._id })
    })
  }

  private async get(id: ObjectId): Promise<UploadDocument> {
    const upload = await this.database.uploads.findOne({ _id: id, createdAt: { $gt: new Date(Date.now() - LIFETIME) } })
    if (!upload) throw Errors.uploadNotFound()
    return upload
  }

  /** Null when one is missing or not whole. Some damaged pictures can still be read, so the picture itself does not tell. */
  private async readParts(upload: UploadDocument): Promise<Buffer | null> {
    const parts: Buffer[] = []
    for (let index = 0; index < partCountOf(upload); index++) {
      const part = await this.files.read(toPartName(upload._id, index))
      if (!part) return null
      parts.push(part)
    }
    const content = Buffer.concat(parts)
    return content.length === upload.size ? content : null
  }

  private async deleteParts(upload: UploadDocument): Promise<void> {
    for (let index = 0; index < partCountOf(upload); index++) await this.files.delete(toPartName(upload._id, index))
  }
}
