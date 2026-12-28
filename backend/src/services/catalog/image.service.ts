import { IMAGE_SIZES, type ImageDTO, type ImageSize } from '@webshop/shared'
import { ObjectId } from 'mongodb'
import sharp from 'sharp'
import type { Database } from '../../database/database.ts'
import { Errors } from '../../errors.ts'
import type { PictureSettings } from '../../settings/pictures.ts'
import type { FileStore } from '../storage/fileStore.ts'

/** The message of `image.not_readable` names them. */
const FORMATS = ['jpeg', 'png', 'webp']
/** A picture that no product uses may belong to a form that is still open. */
const UNUSED_AFTER = 24 * 60 * 60_000

const toFileName = (id: ObjectId, size: ImageSize): string => `images/${id.toHexString()}-${size}.webp`

/**
 * The files of a picture are in the storage. The database only knows that there is a picture and when it was last used. A document
 * is made before its files and deleted after them, so there is never a file that nobody would delete.
 */
export class ImageService {
  private readonly database: Database
  private readonly files: FileStore
  private readonly settings: PictureSettings

  constructor(database: Database, files: FileStore, settings: PictureSettings) {
    this.database = database
    this.files = files
    this.settings = settings
  }

  /**
   * The upload is decoded and written again as WebP. What is stored was made here, so a file that only pretends to be a picture, or
   * hides something in one, does not get through. The place where a photo was taken is removed as well.
   */
  async add(upload: Buffer): Promise<ImageDTO> {
    const maxPixels = this.settings.maxMegapixels * 1_000_000
    const small = await convert(upload, IMAGE_SIZES.small, maxPixels)
    const large = await convert(upload, IMAGE_SIZES.large, maxPixels)
    const _id = new ObjectId()
    await this.database.images.insertOne({ _id, usedAt: new Date(), isDeleting: false })
    await this.files.save(toFileName(_id, 'small'), small)
    await this.files.save(toFileName(_id, 'large'), large)
    return { id: _id.toHexString() }
  }

  async read(id: ObjectId, size: ImageSize): Promise<Buffer> {
    const image = await this.files.read(toFileName(id, size))
    if (!image) throw Errors.imageNotFound()
    return image
  }

  /** For a product that is about to be saved with them. Until then, `deleteUnused` leaves them alone. Throws when one does not exist. */
  async reserve(ids: ObjectId[]): Promise<void> {
    const { matchedCount } = await this.database.images.updateMany({ _id: { $in: ids }, isDeleting: false }, { $set: { usedAt: new Date() } })
    if (matchedCount !== ids.length) throw Errors.imageNotFound()
  }

  /**
   * For a product that is about to be saved without them. They stay for another day, so a backup of the files that is made after the one
   * of the database holds every picture that the database shows.
   */
  async release(ids: ObjectId[]): Promise<void> {
    await this.database.images.updateMany({ _id: { $in: ids } }, { $set: { usedAt: new Date() } })
  }

  /** Deletes pictures that neither a product nor an order shows, and goes on with those that were interrupted. Throws at the end when some are left. */
  async deleteUnused(): Promise<void> {
    const used: unknown[] = await this.database.products.distinct('imageIds')
    used.push(...(await this.database.orders.distinct('lines.imageId') as unknown[]))
    // Marked in one step with the condition: a product that is saved with a picture right now either comes first, or is refused.
    await this.database.images.updateMany(
      { usedAt: { $lt: new Date(Date.now() - UNUSED_AFTER) }, _id: { $nin: used.filter((id) => id instanceof ObjectId) } }, { $set: { isDeleting: true } },
    )
    const failures: { id: ObjectId; error: unknown }[] = []
    for await (const { _id } of this.database.images.find({ isDeleting: true })) {
      try {
        await this.files.delete(toFileName(_id, 'small'))
        await this.files.delete(toFileName(_id, 'large'))
      } catch (error) {
        // One file that is locked must not keep all others from being deleted.
        failures.push({ id: _id, error })
        continue
      }
      await this.database.images.deleteOne({ _id })
    }
    const [first] = failures
    if (first) throw new Error(`Pictures that could not be deleted: ${failures.length}. The first one: ${first.id.toHexString()}`, { cause: first.error })
  }
}

async function convert(upload: Buffer, width: number, maxPixels: number): Promise<Buffer> {
  try {
    const image = sharp(upload, { limitInputPixels: maxPixels, failOn: 'error' })
    const { format } = await image.metadata()
    if (!format || !FORMATS.includes(format)) throw new Error(`The format ${format} is not allowed`)
    return await image.rotate().resize({ width, height: width, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer()
  } catch (error) {
    // Everything that sharp throws comes from the file.
    if (error instanceof Error && error.constructor === Error) throw Errors.imageNotReadable(error)
    throw error
  }
}
